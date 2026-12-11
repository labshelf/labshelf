# Code cell driver: what is left

The failures found on 2026-12-11 (Python 3.15, R 4.6, Wolfram 14.3, VS Code 1.150, macOS) are fixed: framed driver output with a per-session nonce, live parts, an interrupt that keeps the session, the stdin channel moved off descriptor 0, output cleaning and caps, value figures in `image`, tables and math parts, the error style, the restarted notice, whole-number slider steps, the R console semantics, and the Mathematica fallbacks and TeX rewrites. What remains are limits of the platforms or of the chosen fixes.

## All languages

1. Live output reaches only the VS Code notes editor. The reader, library, Spaces and browser hosts still show a run's output when it ends: their `cellState` messages carry no live text yet.
2. The memory guard stops a run whose driver holds more than half of the machine's memory (the physical footprint on macOS, the resident size elsewhere). A 4 GB allocation on a 36 GB machine still succeeds by design; there is no setting for the limit. Windows has no guard.
3. A slider declared with whole numbers steps by 1. This also applies to a Mathematica `Manipulate` slider such as `{n, 1, 10}`, which Mathematica treats as continuous; write a step (`{n, 1, 10, 0.1}`) to keep it continuous.

## Windows

1. R reads its requests on stdin there (no `/dev/fd`), so `readLines(file("stdin"))` still waits until the timeout, and a `sink()` left open by a cell is closed after it with a warning.
2. Stop and timeouts kill the R driver (there is no SIGINT to send), so its definitions are lost; Python and Mathematica use the abort file and keep theirs.

## Python

1. A multiprocessing child started by spawn (the macOS and Windows default) runs the imports, functions, classes and literal assignments of the earlier cells, not the rest; a function that reads another computed global fails in the child.
2. A plotly figure with traces other than scatter, scatter3d and surface needs kaleido to be shown as an image; without it the cell says so.

## R

1. On POSIX `readLines(file("stdin"))` and `scan(file = "stdin")` return nothing at once instead of an error that says stdin is not connected.
2. htmlwidgets other than DT tables and plotly scatter figures are not shown; the cell says that the widget needs a browser.
3. A figure is sent before the next *visible* value; text printed by `print()` or `cat()` right after a plot in the same cell comes before the figure, since the driver cannot tell when a later expression only adds to the same plot.
