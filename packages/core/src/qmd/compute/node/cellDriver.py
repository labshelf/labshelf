# Persistent cell driver: reads one JSON request per line and keeps one namespace, the module registered as __main__, for the life of the process.
# Every line the driver writes for the host starts with the marker "\u0001LABSHELF:<nonce>\u0001" (the nonce comes in LABSHELF_FRAME), so printed text
# can never pass for one. A frame is {ready: true} once at startup; {id, part} for a part of run id sent while it runs ({kind: "stream", name, text},
# {kind: "image", src, plot?}, {kind: "table", text} or {kind: "math", tex}); or the response {id, text|latex|image|error, plot?, warnings?} that ends request id.
# A request {id, variables: true} is answered {id, variables: [{name, type, summary}], truncated} from the namespace, without running code.
# Requests come on the descriptor LABSHELF_REQUEST_FD, else on stdin, which the driver then moves off descriptor 0: a cell that reads stdin gets an
# error at once instead of waiting on the requests. A run stops on SIGINT, or when the file LABSHELF_ABORT_FILE appears: the cell gets
# KeyboardInterrupt and the namespace lives on.
# plot is a labshelf-plot v1 spec as a JSON string, sent beside the PNG when the figure is one Axes of lines, scatters and 3D surfaces.
import ast, base64, builtins, html, importlib.machinery, inspect, io, json, linecache, os, re, signal, sys, threading, time, tokenize, traceback, types, warnings

# PLATFORM: cells run headlessly in the helper, including when the user calls pyplot.show().
os.environ.setdefault("MPLBACKEND", "Agg")

MARKER = "\u0001LABSHELF:" + os.environ.pop("LABSHELF_FRAME", "") + "\u0001"
NOTE_FILE = os.environ.pop("LABSHELF_NOTE_FILE", None)
ABORT_FILE = os.environ.pop("LABSHELF_ABORT_FILE", None)
REQUEST_FD = os.environ.pop("LABSHELF_REQUEST_FD", None)

# Frames go to a copy of descriptor 1, so a cell that redirects descriptor 1 does not take them, and they stay in order with what the cell writes there.
FRAMES = open(os.dup(1), "w", encoding="utf-8", newline="\n")
FRAME_LOCK = threading.RLock()

def frame(payload):
    line = MARKER + json.dumps(payload) + "\n"
    with FRAME_LOCK:
        FRAMES.write(line)
        FRAMES.flush()

def emit(request_id, payload):
    frame({"id": request_id, **payload})

def emit_part(request_id, part):
    frame({"id": request_id, "part": part})

# The run in flight: its request id (None between runs) and whether it is a preview.
RUN = types.SimpleNamespace(id=None, preview=False)
# A pool worker runs each task as the cell that submitted it.
OWNER = threading.local()

def owner_cell():
    # The run a write belongs to: the submitting cell in a pool task, else the cell that started the thread, else the run in flight.
    cell = getattr(OWNER, "cell", None)
    if cell is not None:
        return cell
    thread = threading.current_thread()
    if thread is threading.main_thread():
        return RUN.id
    return getattr(thread, "_labshelf_cell", RUN.id)

_thread_start = threading.Thread.start

def thread_start(self, *args, **kwargs):
    # A thread belongs to the cell that started it, so what it prints after that cell returned never lands in a later cell's output.
    if not hasattr(self, "_labshelf_cell"):
        self._labshelf_cell = owner_cell()
    return _thread_start(self, *args, **kwargs)

threading.Thread.start = thread_start

class BytesSink(io.RawIOBase):
    # The `buffer` of a frame stream: bytes are decoded and written as text.
    def __init__(self, stream):
        self.stream = stream

    def writable(self):
        return True

    def write(self, data):
        self.stream.write(bytes(data).decode("utf-8", "replace"))
        return len(data)

class FrameStream(io.TextIOBase):
    # sys.stdout or sys.stderr for the whole session: text is sent as a stream part of the run it belongs to, once it ends a line (or holds a
    # carriage return, or is long), so progress lines show while the cell runs. Text written while no run owns it is dropped.
    def __init__(self, name, fd):
        self.stream_name, self.fd, self.held = name, fd, {}

    encoding = "utf-8"
    errors = "replace"

    @property
    def buffer(self):
        return BytesSink(self)

    def writable(self):
        return True

    def isatty(self):
        return False

    def fileno(self):
        return self.fd

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError("write() argument must be str, not " + type(text).__name__)
        if not text:
            return 0
        cell = owner_cell()
        if cell is None:
            return len(text)
        with FRAME_LOCK:
            # The other stream's held text was written first, so it goes first.
            for other in STREAMS:
                if other is not self:
                    other.send(cell)
            held = self.held.get(cell, "") + text
            if "\n" in text or "\r" in text or len(held) > 8192:
                self.held.pop(cell, None)
                emit_part(cell, {"kind": "stream", "name": self.stream_name, "text": held})
            else:
                self.held[cell] = held
        return len(text)

    def send(self, cell):
        with FRAME_LOCK:
            held = self.held.pop(cell, None)
            if held:
                emit_part(cell, {"kind": "stream", "name": self.stream_name, "text": held})

    def flush(self):
        cell = owner_cell()
        if cell is not None:
            self.send(cell)

STREAMS = (FrameStream("stdout", 1), FrameStream("stderr", 2))

def send_streams(cell):
    for stream in STREAMS:
        stream.send(cell)

NO_INPUT = "Cells cannot read input: stdin is not connected. Set the value in the code, or make it a cell param."

class NoInput(io.TextIOBase):
    # sys.stdin for the whole session: input() and every read fail at once with NO_INPUT.
    encoding = "utf-8"

    def readable(self):
        return True

    def isatty(self):
        return False

    def fileno(self):
        return 0

    def read(self, size=-1):
        raise EOFError(NO_INPUT)

    def readline(self, size=-1):
        raise EOFError(NO_INPUT)

def request_stream():
    # The request lines; when they come on stdin, descriptor 0 becomes the null device, so child processes cannot read them either.
    if REQUEST_FD:
        fd = int(REQUEST_FD)
        os.set_inheritable(fd, False)
    else:
        fd = os.dup(0)
        null = os.open(os.devnull, os.O_RDONLY)
        os.dup2(null, 0)
        os.close(null)
    return open(fd, "r", encoding="utf-8")

def on_interrupt(signum, current):
    # A cancel or a timeout of the host; between runs it is ignored, so a late one never ends the session.
    if RUN.id is not None:
        raise KeyboardInterrupt

def interrupt_main():
    if hasattr(signal, "pthread_kill"):
        signal.pthread_kill(threading.main_thread().ident, signal.SIGINT)
    else:
        import _thread
        _thread.interrupt_main()

def watch_abort():
    # PLATFORM: Windows has no SIGINT for a child process, so there the host creates the abort file instead.
    while True:
        time.sleep(0.1)
        if not os.path.exists(ABORT_FILE):
            continue
        try:
            os.remove(ABORT_FILE)
        except OSError:
            pass
        if RUN.id is not None:
            interrupt_main()

def drop_abort_file():
    if ABORT_FILE:
        try:
            os.remove(ABORT_FILE)
        except OSError:
            pass

MESH_TRIANGLES = 20000

def round4(v):
    r = float(f"{v:.4g}")
    return 0.0 if r == 0 else r

def plot_values(values):
    import numpy
    out = []
    for v in numpy.ma.filled(numpy.ma.asarray(values, dtype=float), numpy.nan).ravel().tolist():
        out.append(round4(v) if numpy.isfinite(v) else None)
    return out

def visible(artist):
    return artist.get_visible()

def artist_name(artist, trace):
    label = artist.get_label()
    if isinstance(label, str) and label and not label.startswith("_"):
        trace["name"] = label
    return trace

def single_color(colors):
    import numpy
    from matplotlib.colors import to_hex
    colors = numpy.asarray(colors, dtype=float)
    if colors.ndim != 2 or len(colors) == 0 or not (colors == colors[0]).all():
        return None
    return to_hex(colors[0])

def line_trace(line, dim):
    from matplotlib.colors import to_hex
    if dim == 3:
        xs, ys, zs = line.get_data_3d()
        trace = {"x": plot_values(xs), "y": plot_values(ys), "z": plot_values(zs)}
    else:
        trace = {"x": plot_values(line.get_xdata()), "y": plot_values(line.get_ydata())}
    no_line = line.get_linestyle() in ("None", "none", "", " ")
    marker = line.get_marker()
    has_marker = marker not in (None, "None", "none", "", " ")
    trace = {"type": "points" if no_line and has_marker else "line", **trace}
    trace["color"] = to_hex(line.get_color())
    return artist_name(line, trace)

def scatter_trace(collection, dim):
    import numpy
    if dim == 3:
        xs, ys, zs = collection._offsets3d
        trace = {"type": "points", "x": plot_values(xs), "y": plot_values(ys), "z": plot_values(zs)}
    else:
        offsets = numpy.ma.asarray(collection.get_offsets())
        trace = {"type": "points", "x": plot_values(offsets[:, 0]), "y": plot_values(offsets[:, 1])}
    color = single_color(collection.get_facecolor()) if collection.get_array() is None else None
    if color:
        trace["color"] = color
    return artist_name(collection, trace)

def mesh_polygons(collection):
    # The stored 3D polygons: _faces (padded, with an invalid-vertex mask) on current matplotlib, _vec/_segslices before it.
    import numpy
    if hasattr(collection, "_faces"):
        faces = numpy.asarray(collection._faces, dtype=float)
        invalid = numpy.broadcast_to(numpy.asarray(collection._invalid_vertices, dtype=bool), faces.shape[:2])
        return [face[~mask] for face, mask in zip(faces, invalid)]
    if hasattr(collection, "_vec") and hasattr(collection, "_segslices"):
        vec = numpy.asarray(collection._vec, dtype=float)
        return [vec[:3, part].T for part in collection._segslices]
    raise ValueError("no stored 3D vertices")

def mesh_trace(collection):
    import numpy
    index, vertices, faces = {}, [], []
    for polygon in mesh_polygons(collection):
        if len(polygon) < 3 or not numpy.isfinite(polygon).all():
            continue
        corners = []
        for point in polygon.tolist():
            key = tuple(point)
            if key not in index:
                index[key] = len(vertices)
                vertices.append([round4(v) for v in key])
            corners.append(index[key])
        for i in range(1, len(corners) - 1):
            faces.append([corners[0], corners[i], corners[i + 1]])
        if len(faces) > MESH_TRIANGLES:
            raise ValueError("too many triangles")
    trace = {"type": "mesh", "vertices": vertices, "faces": faces}
    color = single_color(collection.get_facecolor()) if collection.get_array() is None else None
    if color:
        trace["color"] = color
    return artist_name(collection, trace)

def plot_axis(axes, letter):
    axis = {}
    label = getattr(axes, "get_" + letter + "label")()
    if label:
        axis["label"] = label
    if getattr(axes, "get_" + letter + "scale")() == "log":
        axis["log"] = True
    if not getattr(axes, "get_autoscale" + letter + "_on")():
        lo, hi = getattr(axes, "get_" + letter + "lim")()
        axis["range"] = [round4(float(lo)), round4(float(hi))]
    return axis

def build_spec(figure):
    from matplotlib.collections import PathCollection
    from matplotlib.lines import Line2D
    all_axes = figure.get_axes()
    if len(all_axes) != 1:
        return None
    suptitle = getattr(figure, "_suptitle", None)
    if any(visible(text) and text is not suptitle for text in figure.texts):
        return None
    for group in (figure.images, figure.lines, figure.patches, figure.artists, getattr(figure, "subfigs", [])):
        if any(visible(artist) for artist in group):
            return None
    axes = all_axes[0]
    dim = 3 if hasattr(axes, "get_zlim") else 2
    for group in (axes.patches, axes.images, axes.texts, axes.tables, axes.artists):
        if any(visible(artist) for artist in group):
            return None
    if dim == 3:
        from mpl_toolkits.mplot3d.art3d import Line3D, Path3DCollection, Poly3DCollection
    traces, triangles = [], 0
    for line in axes.lines:
        if not visible(line):
            continue
        if dim == 3 and not isinstance(line, Line3D):
            return None
        if dim == 2 and type(line) is not Line2D:
            return None
        traces.append(line_trace(line, dim))
    for collection in axes.collections:
        if not visible(collection):
            continue
        if dim == 3 and type(collection) is Path3DCollection:
            traces.append(scatter_trace(collection, dim))
        elif dim == 2 and type(collection) is PathCollection:
            traces.append(scatter_trace(collection, dim))
        elif dim == 3 and type(collection) is Poly3DCollection:
            trace = mesh_trace(collection)
            triangles += len(trace["faces"])
            if triangles > MESH_TRIANGLES:
                return None
            traces.append(trace)
        else:
            return None
    if not traces:
        return None
    letters = ("x", "y", "z") if dim == 3 else ("x", "y")
    spec = {"v": 1, "dim": dim, "axes": {letter: plot_axis(axes, letter) for letter in letters}, "traces": traces}
    title = axes.get_title() or (suptitle.get_text() if suptitle is not None and visible(suptitle) else "")
    if title:
        spec["title"] = title
    return spec

def plot_spec(figure):
    # Reads the figure only; any failure means the figure gets no spec, never an error.
    try:
        spec = build_spec(figure)
        return json.dumps(spec, separators=(",", ":"), allow_nan=False) if spec else None
    except Exception:
        return None

# The longer side of a stored PNG in pixels: a huge figure is written at a lower dpi instead of as a multi-megabyte data URL.
MAX_IMAGE_PIXELS = 2000
IMAGE_DPI = 160

def figure_png(figure, pyplot):
    # The PNG stays theme-neutral: dark ink on a transparent background, which dark themes invert when they show it.
    for axes in figure.get_axes():
        axes.patch.set_facecolor("none")
    legends = list(figure.legends) + [axes.get_legend() for axes in figure.get_axes() if axes.get_legend() is not None]
    for legend in legends:
        frame = legend.get_frame()
        frame.set_alpha(None)
        frame.set_facecolor((1, 1, 1, 0.5))
    width, height = figure.get_size_inches()
    dpi = min(IMAGE_DPI, MAX_IMAGE_PIXELS / max(width, height, 1e-6))
    buffer = io.BytesIO()
    figure.savefig(buffer, format="png", dpi=dpi, transparent=True, facecolor="none", edgecolor="none", bbox_inches="tight", pad_inches=0.05)
    if pyplot is not None:
        pyplot.close(figure)
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")

def figure_part(figure, pyplot):
    plot = plot_spec(figure)
    part = {"kind": "image", "src": figure_png(figure, pyplot)}
    return {**part, "plot": plot} if plot else part


def other_figures(pyplot, value):
    # The open figures other than the value's, in the order they were made, each as an image part; they are closed.
    figures = [pyplot.figure(number) for number in pyplot.get_fignums()]
    return [figure_part(figure, pyplot) for figure in figures if figure is not value]

def matplotlib_value(value):
    module = type(value).__module__.split(".")[0]
    # mplot3d artists (plot_surface, a 3D ax.plot) live in mpl_toolkits and count as matplotlib values.
    plotting = ("matplotlib", "mpl_toolkits")
    artists = isinstance(value, (list, tuple)) and value and all(type(item).__module__.split(".")[0] in plotting for item in value)
    return value is None or module in plotting or artists

def figure_result(value, preview=False):
    # The value's figure (a figure, a matplotlib artist or None with a figure open): {image, plot?} or, for a preview with a spec, {plot}; None otherwise.
    # The other open figures are sent as parts before it and every figure is closed.
    pyplot = sys.modules.get("matplotlib.pyplot")
    if pyplot is None or not matplotlib_value(value):
        return None
    numbers = pyplot.get_fignums()
    figure = value if hasattr(value, "savefig") else pyplot.figure(numbers[-1]) if numbers else None
    if figure is None:
        return None
    plot = plot_spec(figure)
    if preview and plot:
        # A preview shows the spec only; every figure is still closed so none leaks into the next run.
        pyplot.close("all")
        return {"plot": plot}
    if not preview:
        for part in other_figures(pyplot, figure):
            emit_part(RUN.id, part)
    image = figure_png(figure, pyplot)
    return {"image": image, "plot": plot} if plot else {"image": image}

def close_figures():
    pyplot = sys.modules.get("matplotlib.pyplot")
    if pyplot is not None:
        pyplot.close("all")

def send_open_figures():
    # pyplot.show(): the open figures are shown now, in order, and closed.
    pyplot = sys.modules.get("matplotlib.pyplot")
    cell = owner_cell()
    if pyplot is None or cell is None or RUN.preview:
        return
    send_streams(cell)
    for part in other_figures(pyplot, None):
        emit_part(cell, part)

# Rich values: what a notebook would show for an object, as one of {latex}, {image, plot?}, {plot}, {table} or {text}.

def png_url(data):
    if isinstance(data, str):
        data = base64.b64decode(data)
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")

def mime_bundle(value):
    # The formats an object offers through _repr_mimebundle_ and the _repr_*_ methods; a method that fails or answers None offers nothing.
    bundle = {}
    method = getattr(value, "_repr_mimebundle_", None)
    if callable(method):
        try:
            got = method(include=None, exclude=None)
            got = got[0] if isinstance(got, tuple) else got
            if isinstance(got, dict):
                bundle.update(got)
        except Exception:
            pass
    for mime, name in (("image/png", "_repr_png_"), ("text/latex", "_repr_latex_"), ("text/markdown", "_repr_markdown_"), ("text/html", "_repr_html_")):
        method = getattr(value, name, None)
        if mime in bundle or not callable(method):
            continue
        try:
            got = method()
            got = got[0] if isinstance(got, tuple) else got
            if got is not None:
                bundle[mime] = got
        except Exception:
            pass
    return bundle

def strip_math(tex):
    tex = tex.strip()
    for opener, closer in (("$$", "$$"), ("\\[", "\\]"), ("$", "$")):
        if tex.startswith(opener) and tex.endswith(closer) and len(tex) > len(opener) + len(closer):
            return tex[len(opener):-len(closer)].strip()
    return tex

def is_pipe_table(text):
    lines = text.strip().splitlines()
    return len(lines) >= 2 and all(line.strip().startswith("|") for line in lines) and re.fullmatch(r"\s*\|(\s*:?-+:?\s*\|)+\s*", lines[1]) is not None

def html_text(markup):
    # An HTML-only object is shown as its text, since a note shows no HTML.
    text = re.sub(r"<(script|style)[\s\S]*?</\1>", "", markup, flags=re.I)
    text = re.sub(r"<br\s*/?>|</(p|div|tr|li|h[1-6])>", "\n", text, flags=re.I)
    text = html.unescape(re.sub(r"<[^>]+>", "", text))
    return "\n".join(line.rstrip() for line in text.splitlines() if line.strip())

def represent(value):
    module = type(value).__module__.split(".")[0]
    if hasattr(value, "savefig"):
        pyplot = sys.modules.get("matplotlib.pyplot")
        plot = plot_spec(value)
        image = figure_png(value, pyplot)
        return {"image": image, "plot": plot} if plot else {"image": image}
    if module == "sympy" or hasattr(value, "_sympy_"):
        import sympy
        return {"latex": sympy.latex(value)}
    if module == "plotly" and hasattr(value, "to_plotly_json"):
        return plotly_result(value)
    if type(value).__name__ == "Styler" and hasattr(value, "data"):
        # A pandas Styler shows its data; the styling is HTML, which a note does not show.
        return {"text": str(value.data)}
    bundle = mime_bundle(value)
    if bundle.get("image/png"):
        return {"image": png_url(bundle["image/png"])}
    if isinstance(bundle.get("text/latex"), str) and bundle["text/latex"].strip():
        return {"latex": strip_math(bundle["text/latex"])}
    if isinstance(bundle.get("text/markdown"), str):
        markdown = bundle["text/markdown"].strip()
        return {"table": markdown} if is_pipe_table(markdown) else {"text": markdown}
    plain = bundle.get("text/plain")
    text = plain if isinstance(plain, str) else str(value)
    # An object that offers only HTML (its text is the default `<… object>` repr) is shown as the HTML's text.
    if isinstance(bundle.get("text/html"), str) and re.fullmatch(r"<[^\n]*>", text.strip()):
        return {"text": html_text(bundle["text/html"])}
    return {"text": text}

def parts_of(value):
    shown = represent(value)
    if "latex" in shown:
        return [{"kind": "math", "tex": shown["latex"]}]
    if "table" in shown:
        return [{"kind": "table", "text": shown["table"]}]
    if "image" in shown:
        return [{"kind": "image", "src": shown["image"], **({"plot": shown["plot"]} if shown.get("plot") else {})}]
    if "plot" in shown:
        return [{"kind": "stream", "name": "stdout", "text": "A plot that could not be drawn as an image (install matplotlib).\n"}]
    text = shown.get("text", "")
    return [{"kind": "stream", "name": "stdout", "text": text + "\n"}] if text else []

def display(*values, **options):
    # IPython's display() for cells: each value is shown where it is called, in order with what the cell prints.
    cell = owner_cell()
    if cell is None:
        return None
    send_streams(cell)
    pyplot = sys.modules.get("matplotlib.pyplot")
    for value in values:
        for part in parts_of(value):
            emit_part(cell, part)
        if pyplot is not None and hasattr(value, "savefig"):
            pyplot.close(value)
    return None

builtins.display = display

# plotly figures: a figure of scatter, scatter3d and surface traces becomes a labshelf-plot spec drawn by matplotlib for its PNG; any other
# figure is a PNG through kaleido when it is installed.

PLOTLY_2D = ("scatter", "scattergl")

def plotly_color(trace):
    for owner in ("line", "marker"):
        color = getattr(getattr(trace, owner, None), "color", None)
        if isinstance(color, str):
            try:
                from matplotlib.colors import to_hex
                return to_hex(color)
            except Exception:
                return color if re.fullmatch(r"#[0-9a-fA-F]{6}", color) else None
    return None

def plotly_trace(trace, dim):
    import numpy
    kind = trace.type
    if kind == "surface":
        z = numpy.asarray(trace.z, dtype=float)
        if z.ndim != 2 or z.size == 0:
            return None
        rows, cols = z.shape
        x = numpy.arange(cols) if trace.x is None else numpy.asarray(trace.x, dtype=float)
        y = numpy.arange(rows) if trace.y is None else numpy.asarray(trace.y, dtype=float)
        if x.ndim == 1:
            x, y = numpy.meshgrid(x, y)
        if x.shape != z.shape or y.shape != z.shape or 2 * (rows - 1) * (cols - 1) > MESH_TRIANGLES:
            return None
        vertices = [[round4(a), round4(b), round4(c)] for a, b, c in zip(x.ravel(), y.ravel(), z.ravel())]
        faces = []
        for r in range(rows - 1):
            for c in range(cols - 1):
                i = r * cols + c
                faces += [[i, i + 1, i + cols], [i + 1, i + cols + 1, i + cols]]
        return artist_name_text(trace, {"type": "mesh", "vertices": vertices, "faces": faces})
    if trace.y is None:
        return None
    ys = numpy.asarray(trace.y, dtype=float)
    xs = numpy.arange(len(ys)) if trace.x is None else trace.x
    mode = trace.mode or ("lines+markers" if len(ys) <= 20 else "lines")
    out = {"type": "line" if "lines" in mode else "points", "x": plot_values(xs), "y": plot_values(ys)}
    if dim == 3:
        if trace.z is None:
            return None
        out["z"] = plot_values(trace.z)
    color = plotly_color(trace)
    if color:
        out["color"] = color
    return artist_name_text(trace, out)

def artist_name_text(trace, out):
    if isinstance(trace.name, str) and trace.name:
        out["name"] = trace.name
    return out

def plotly_axis(axis):
    out = {}
    title = getattr(getattr(axis, "title", None), "text", None)
    if isinstance(title, str) and title:
        out["label"] = title
    if getattr(axis, "type", None) == "log":
        out["log"] = True
    return out

def plotly_spec(figure):
    try:
        kinds = {trace.type for trace in figure.data}
        if not kinds:
            return None
        dim = 2 if kinds <= set(PLOTLY_2D) else 3 if kinds <= {"scatter3d", "surface"} else None
        if dim is None:
            return None
        traces = [plotly_trace(trace, dim) for trace in figure.data]
        if any(trace is None for trace in traces):
            return None
        layout = figure.layout
        axes = layout.scene if dim == 3 else layout
        letters = ("x", "y", "z") if dim == 3 else ("x", "y")
        spec = {"v": 1, "dim": dim, "axes": {letter: plotly_axis(getattr(axes, letter + "axis", None)) for letter in letters}, "traces": traces}
        title = getattr(layout.title, "text", None)
        if isinstance(title, str) and title:
            spec["title"] = title
        return json.dumps(spec, separators=(",", ":"), allow_nan=False)
    except Exception:
        return None

def spec_png(plot):
    # A PNG of a labshelf-plot spec drawn with matplotlib, or None without it.
    try:
        import numpy
        from matplotlib.figure import Figure
    except Exception:
        return None
    spec = json.loads(plot)
    figure = Figure(figsize=(6.4, 4.8))
    axes = figure.add_subplot(projection="3d" if spec["dim"] == 3 else None)
    values = lambda key, trace: numpy.array([numpy.nan if v is None else v for v in trace[key]], dtype=float)
    for trace in spec["traces"]:
        style = {"color": trace["color"]} if trace.get("color") else {}
        if trace.get("name"):
            style["label"] = trace["name"]
        if trace["type"] == "mesh":
            vertices = numpy.array(trace["vertices"], dtype=float)
            axes.plot_trisurf(vertices[:, 0], vertices[:, 1], vertices[:, 2], triangles=trace["faces"], cmap=None if style.get("color") else "viridis", **style)
            continue
        coords = [values(key, trace) for key in (("x", "y", "z") if spec["dim"] == 3 else ("x", "y"))]
        if trace["type"] == "line":
            axes.plot(*coords, **style)
        else:
            axes.scatter(*coords, s=12, **style)
    for letter, axis in spec["axes"].items():
        if axis.get("label"):
            getattr(axes, "set_" + letter + "label")(axis["label"])
        if axis.get("log") and letter != "z":
            getattr(axes, "set_" + letter + "scale")("log")
    if spec.get("title"):
        axes.set_title(spec["title"])
    if any(trace.get("name") for trace in spec["traces"]):
        axes.legend()
    return figure_png(figure, None)

def plotly_result(figure):
    plot = plotly_spec(figure)
    image = spec_png(plot) if plot else None
    if image is None:
        try:
            image = png_url(figure.to_image(format="png"))
        except Exception:
            image = None
    if image:
        return {"image": image, "plot": plot} if plot else {"image": image}
    if plot:
        return {"plot": plot}
    kinds = ", ".join(sorted({trace.type for trace in figure.data})) or "no"
    return {"text": "A plotly figure with " + kinds + " traces: install kaleido (pip install kaleido) to show it as an image."}

# Patches applied when a module is first imported: pyplot.show() and Figure.show() show the open figures, plotly's show() and IPython's display()
# show in the cell, and a multiprocessing child started by spawn gets the cell's definitions.

def patch_pyplot(module):
    module.show = lambda *args, **kwargs: send_open_figures()

def patch_figure(module):
    module.Figure.show = lambda self, *args, **kwargs: display(self)

def patch_plotly_io(module):
    module.show = lambda figure, *args, **kwargs: display(figure)

def patch_ipython_display(module):
    module.display = lambda *values, **options: display(*values)

def patch_pool(module):
    submit = module.ThreadPoolExecutor.submit
    def labshelf_submit(self, fn, /, *args, **kwargs):
        cell = owner_cell()
        def run(*inner, **named):
            OWNER.cell = cell
            try:
                return fn(*inner, **named)
            finally:
                OWNER.cell = None
        return submit(self, run, *args, **kwargs)
    module.ThreadPoolExecutor.submit = labshelf_submit

# The statements a spawned multiprocessing child runs as its __main__: every import, function, class and literal assignment the cells ran, in order.
DEFINITIONS = []
DEFINITION_NODES = (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)

def keep_definitions(tree, code):
    for node in tree.body:
        literal = isinstance(node, ast.Assign) and all(isinstance(target, ast.Name) for target in node.targets)
        if literal:
            try:
                ast.literal_eval(node.value)
            except Exception:
                literal = False
        if isinstance(node, DEFINITION_NODES) or literal:
            segment = ast.get_source_segment(code, node, padded=True)
            if segment:
                DEFINITIONS.append(segment.lstrip())

def patch_spawn(module):
    prepare = module.get_preparation_data
    def get_preparation_data(name):
        data = prepare(name)
        data.pop("init_main_from_name", None)
        import tempfile
        path = os.path.join(tempfile.gettempdir(), "labshelf-cells-" + str(os.getpid()) + ".py")
        with open(path, "w", encoding="utf-8") as file:
            file.write("\n\n".join(DEFINITIONS) + "\n")
        data["init_main_from_path"] = path
        return data
    module.get_preparation_data = get_preparation_data

class PostImport:
    # A meta path finder that runs a patch right after a module's own code, on its first import.
    def __init__(self, patches):
        self.patches = patches

    def find_spec(self, name, path=None, target=None):
        patch = self.patches.get(name)
        if patch is None:
            return None
        spec = importlib.machinery.PathFinder.find_spec(name, path)
        if spec is None or spec.loader is None or not hasattr(spec.loader, "exec_module"):
            return None
        run = spec.loader.exec_module
        def exec_module(module):
            run(module)
            try:
                patch(module)
            except Exception:
                pass
        spec.loader.exec_module = exec_module
        return spec

sys.meta_path.insert(0, PostImport({
    "matplotlib.pyplot": patch_pyplot,
    "matplotlib.figure": patch_figure,
    "plotly.io": patch_plotly_io,
    "IPython.core.display_functions": patch_ipython_display,
    "concurrent.futures.thread": patch_pool,
    "multiprocessing.spawn": patch_spawn,
}))

def ends_with_semicolon(code):
    # `1+1;` shows nothing, as in a notebook.
    try:
        tokens = list(tokenize.generate_tokens(io.StringIO(code).readline))
    except (tokenize.TokenError, SyntaxError):
        return False
    quiet = (tokenize.NEWLINE, tokenize.NL, tokenize.COMMENT, tokenize.ENDMARKER, tokenize.INDENT, tokenize.DEDENT)
    for token in reversed(tokens):
        if token.type not in quiet:
            return token.type == tokenize.OP and token.string == ";"
    return False

TOP_LEVEL_AWAIT = getattr(ast, "PyCF_ALLOW_TOP_LEVEL_AWAIT", 0)
EVENT_LOOP = []

def run_code(code, scope):
    # Code with a top-level await runs on the session's event loop.
    result = eval(code, scope)
    if code.co_flags & inspect.CO_COROUTINE:
        import asyncio
        if not EVENT_LOOP:
            EVENT_LOOP.append(asyncio.new_event_loop())
        result = EVENT_LOOP[0].run_until_complete(result)
    return result

def run_cell(code, scope, preview=False):
    tree = ast.parse(code, "<cell>")
    keep_definitions(tree, code)
    quiet = ends_with_semicolon(code)
    last = tree.body.pop() if tree.body and isinstance(tree.body[-1], ast.Expr) and not quiet else None
    run_code(compile(tree, "<cell>", "exec", flags=TOP_LEVEL_AWAIT), scope)
    value = run_code(compile(ast.Expression(last.value), "<cell>", "eval", flags=TOP_LEVEL_AWAIT), scope) if last else None
    figure = figure_result(value, preview)
    if figure:
        return figure
    pyplot = sys.modules.get("matplotlib.pyplot")
    # Figures left open beside a value that is not one are kept before it, as a notebook shows them.
    if pyplot is not None and not preview:
        for part in other_figures(pyplot, None):
            emit_part(RUN.id, part)
    close_figures()
    return {} if value is None else value_result(value)

def value_result(value):
    shown = represent(value)
    if "table" in shown:
        emit_part(RUN.id, {"kind": "table", "text": shown["table"]})
        return {}
    return shown


PARAM_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_]*")

def invalid_param_name(params):
    # A name must be a plain identifier, and a dunder name could replace the builtins the cell runs on.
    for name in params:
        if not PARAM_NAME.fullmatch(name) or name.startswith("__"):
            return name
    return None

DRIVER_FILE = os.path.abspath(__file__)

def error_text(error, code):
    # The traceback starts at the cell's first frame and never shows the driver's own; the cell's lines are shown from its code.
    linecache.cache["<cell>"] = (len(code), None, code.splitlines(True), "<cell>")
    frames = traceback.extract_tb(error.__traceback__)
    first = next((i for i, frame in enumerate(frames) if frame.filename == "<cell>"), len(frames))
    frames = [frame for frame in frames[first:] if os.path.abspath(frame.filename) != DRIVER_FILE]
    lines = traceback.format_exception_only(type(error), error)
    if frames:
        lines = ["Traceback (most recent call last):\n", *traceback.format_list(frames), *lines]
    message = "".join(lines).rstrip()
    # A missing module names the pip command for this interpreter, so the user installs into the one that runs the cell.
    if isinstance(error, ModuleNotFoundError) and error.name:
        message += '\nInstall it with: "' + sys.executable + '" -m pip install ' + error.name.split(".")[0]
    return message

def warning_lines(caught):
    # Each warning is one line "<Category>: <message> (line <n>)", kept beside the result and never in its text.
    return [f"{w.category.__name__}: {' '.join(str(w.message).split())} (line {w.lineno})" for w in caught]

MAX_VARIABLES = 200
HIDDEN_KINDS = (types.ModuleType, types.FunctionType, types.BuiltinFunctionType, types.MethodType, type)

def cut(text, limit):
    return text if len(text) <= limit else text[:limit - 1] + "\u2026"

def summarise(value):
    # No numpy or pandas import: an array or a frame is recognised by its tuple `shape`.
    if value is None or isinstance(value, (bool, int, float, complex, str)):
        return repr(value)
    shape = getattr(value, "shape", None)
    if isinstance(shape, tuple):
        return f"{shape[0]} \u00d7 {shape[1]}" if len(shape) == 2 else str(shape)
    if isinstance(value, (list, tuple, dict, set, frozenset)):
        return f"len {len(value)}"
    return repr(value)

def is_listed(name, value):
    try:
        return not name.startswith("_") and not isinstance(value, HIDDEN_KINDS)
    except BaseException:
        return True

def list_variables(scope):
    names = sorted(name for name, value in scope.items() if is_listed(name, value))
    listed = []
    for name in names[:MAX_VARIABLES]:
        value = scope[name]
        try:
            kind = type(value).__name__
        except BaseException:
            kind = "?"
        try:
            summary = summarise(value)
        except BaseException:
            summary = "?"
        listed.append({"name": name, "type": cut(str(kind), 40), "summary": cut(str(summary), 80)})
    return {"variables": listed, "truncated": len(names) > MAX_VARIABLES}


def main_scope():
    # The cells run in a fresh module registered as __main__, so pickle finds what they define; __file__ is the note.
    module = types.ModuleType("__main__")
    module.__dict__["__builtins__"] = builtins
    if NOTE_FILE:
        module.__file__ = NOTE_FILE
    sys.modules["__main__"] = module
    return module.__dict__

def serve(request_id, code, scope, preview):
    # Runs one cell and answers it; an interrupt that arrives while it answers is ignored, since RUN.id is cleared first.
    RUN.id, RUN.preview = request_id, preview
    drop_abort_file()
    payload = {}
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            try:
                payload = run_cell(code, scope, preview)
            finally:
                send_streams(request_id)
                RUN.id = None
        except BaseException as error:
            close_figures()
            payload = {"error": error_text(error, code)}
    if caught:
        payload = {**payload, "warnings": warning_lines(caught)}
    send_streams(request_id)
    emit(request_id, payload)

def main():
    sys.path.insert(0, os.getcwd())
    requests = request_stream()
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    scope = main_scope()
    sys.stdout, sys.stderr = STREAMS
    sys.stdin = NoInput()
    signal.signal(signal.SIGINT, on_interrupt)
    if ABORT_FILE:
        threading.Thread(target=watch_abort, name="labshelf-abort", daemon=True).start()
    frame({"ready": True})
    for line in requests:
        if not line.strip():
            continue
        try:
            request = json.loads(line)
            request_id = request["id"]
            wants_variables = request.get("variables") is True
            code = None if wants_variables else request["code"]
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
        if wants_variables:
            emit(request_id, list_variables(scope))
            continue
        # Param values come from the parsed JSON only and are set as data, never evaluated.
        params = request.get("params")
        params = params if isinstance(params, dict) else {}
        rejected = invalid_param_name(params)
        if rejected is not None:
            emit(request_id, {"error": "Invalid parameter name " + rejected})
            continue
        scope.update(params)
        serve(request_id, code, scope, request.get("preview") is True)

main()
