# Persistent cell driver: reads one JSON request per line and keeps one session (the global environment) for the life of the process.
# Every line the driver writes for the host starts with the marker "\001LABSHELF:<nonce>\001" (the nonce comes in LABSHELF_FRAME), so printed
# text can never pass for one. A frame is {ready: true} once at startup; {id, part} for a part of run id sent as it happens ({kind: "stream",
# name: "stderr", text} for a message, {kind: "image", src, plot?} for a figure, {kind: "table", text} for a Markdown table); or the response
# {id, error?, plot?, warnings?} that ends request id. What a cell prints goes to stdout as it is printed, so it shows while the cell runs.
# A request {id, variables: true} is answered {id, variables: [{name, type, summary}], truncated} from the global environment, without running code.
# Each top-level expression runs in order as in the R console: every visible value is printed; a figure is sent when the next one starts, before
# the next printed value, and when the cell ends (also when it fails or closed the device itself). A ggplot value made only of line, path and
# point layers also sends plot, the labshelf-plot spec JSON as a string.
# Requests come on the descriptor LABSHELF_REQUEST_FD (POSIX), else on stdin. A SIGINT stops the run and keeps the session.
# Run as: Rscript cellDriver.R (the user's .Rprofile and .Renviron apply). Base R only: no package is loaded, so the driver needs no installed
# library (ggplot2, knitr, htmlwidgets and plotly are only touched when a value already is one of theirs).

# The driver's own functions and constants live in a private environment, so a cell or a param can never see or replace them.
local({
driver <- environment()

MARKER <- paste0("\001LABSHELF:", Sys.getenv("LABSHELF_FRAME"), "\001")
REQUEST_FD <- Sys.getenv("LABSHELF_REQUEST_FD")
Sys.unsetenv(c("LABSHELF_FRAME", "LABSHELF_REQUEST_FD"))
WINDOWS <- .Platform$OS.type == "windows"

# Frames bypass a sink() the cell opens: on POSIX they go to a connection of their own on descriptor 1.
# PLATFORM: Windows has no /dev/stdout, so there frames use stdout() and a sink left open by a cell is closed after it.
FRAMES <- if (WINDOWS) stdout() else suppressWarnings(file("/dev/stdout", open = "w", raw = TRUE))

# Strings as valid UTF-8: invalid bytes become <xx>, so an error message with bad bytes never breaks the driver.
clean_utf8 <- function(text) {
  text <- as.character(text)
  text[is.na(text)] <- "NA"
  text <- enc2utf8(text)
  bad <- !validUTF8(text)
  if (any(bad)) text[bad] <- iconv(text[bad], "UTF-8", "UTF-8", sub = "byte")
  text[is.na(text)] <- "?"
  text
}

# The request is parsed on code points so the driver does not depend on the locale Rscript starts with.
parse_json_line <- function(line) {
  cp <- utf8ToInt(line)
  n <- length(cp)
  pos <- 1L
  skip <- function() { while (pos <= n && cp[pos] %in% c(32L, 9L, 10L, 13L)) pos <<- pos + 1L }
  hex4 <- function() {
    value <- strtoi(intToUtf8(cp[pos:(pos + 3L)]), 16L)
    if (is.na(value)) stop("bad escape")
    pos <<- pos + 4L
    value
  }
  read_string <- function() {
    pos <<- pos + 1L
    out <- integer(0)
    repeat {
      if (pos > n) stop("unterminated string")
      ch <- cp[pos]
      if (ch == 34L) { pos <<- pos + 1L; break }
      if (ch == 92L) {
        esc <- cp[pos + 1L]
        pos <<- pos + 2L
        if (is.na(esc)) stop("bad escape")
        mapped <- switch(intToUtf8(esc), n = 10L, t = 9L, r = 13L, b = 8L, f = 12L, `/` = 47L, `\\` = 92L, `"` = 34L, NULL)
        if (!is.null(mapped)) {
          out <- c(out, mapped)
        } else if (esc == 117L) {
          unit <- hex4()
          if (unit >= 55296L && unit <= 56319L && pos + 1L <= n && cp[pos] == 92L && cp[pos + 1L] == 117L) {
            pos <<- pos + 2L
            low <- hex4()
            unit <- 65536L + (unit - 55296L) * 1024L + (low - 56320L)
          }
          out <- c(out, unit)
        } else {
          stop("bad escape")
        }
      } else {
        out <- c(out, ch)
        pos <<- pos + 1L
      }
    }
    if (length(out) == 0L) "" else intToUtf8(out)
  }
  read_value <- function() {
    skip()
    if (pos > n) stop("unexpected end")
    ch <- cp[pos]
    if (ch == 34L) return(read_string())
    if (ch == 123L) return(read_object())
    if (ch == 91L) return(read_array())
    start <- pos
    while (pos <= n && !(cp[pos] %in% c(44L, 125L, 93L, 32L, 9L, 10L, 13L))) pos <<- pos + 1L
    token <- intToUtf8(cp[start:(pos - 1L)])
    if (token == "true") return(TRUE)
    if (token == "false") return(FALSE)
    if (token == "null") return(NULL)
    number <- suppressWarnings(as.numeric(token))
    if (is.na(number)) stop("bad value")
    number
  }
  read_array <- function() {
    pos <<- pos + 1L
    out <- list()
    skip()
    if (pos <= n && cp[pos] == 93L) { pos <<- pos + 1L; return(out) }
    repeat {
      out[length(out) + 1L] <- list(read_value())
      skip()
      if (pos > n) stop("unterminated array")
      if (cp[pos] == 44L) { pos <<- pos + 1L; next }
      if (cp[pos] == 93L) { pos <<- pos + 1L; break }
      stop("bad array")
    }
    out
  }
  read_object <- function() {
    pos <<- pos + 1L
    out <- list()
    skip()
    if (pos <= n && cp[pos] == 125L) { pos <<- pos + 1L; return(out) }
    repeat {
      skip()
      if (pos > n || cp[pos] != 34L) stop("bad key")
      key <- read_string()
      skip()
      if (pos > n || cp[pos] != 58L) stop("bad object")
      pos <<- pos + 1L
      out[key] <- list(read_value())
      skip()
      if (pos > n) stop("unterminated object")
      if (cp[pos] == 44L) { pos <<- pos + 1L; next }
      if (cp[pos] == 125L) { pos <<- pos + 1L; break }
      stop("bad object")
    }
    out
  }
  read_value()
}


# Every non-ASCII character is written as \uXXXX, so the line is the same in any locale.
# Printable ASCII with tabs and line breaks is escaped with gsub; the per-code-point loop only runs for other characters.
json_string <- function(text) {
  text <- clean_utf8(paste(clean_utf8(text), collapse = "\n"))
  if (!grepl("[^\\x20-\\x7e\\t\\n\\r]", text, perl = TRUE, useBytes = TRUE)) {
    out <- gsub("\\", "\\\\", text, fixed = TRUE, useBytes = TRUE)
    out <- gsub("\"", "\\\"", out, fixed = TRUE, useBytes = TRUE)
    out <- gsub("\n", "\\n", out, fixed = TRUE, useBytes = TRUE)
    out <- gsub("\r", "\\r", out, fixed = TRUE, useBytes = TRUE)
    out <- gsub("\t", "\\t", out, fixed = TRUE, useBytes = TRUE)
    return(paste0("\"", out, "\""))
  }
  cp <- utf8ToInt(text)
  if (anyNA(cp)) cp <- cp[!is.na(cp)]
  out <- character(length(cp))
  for (i in seq_along(cp)) {
    ch <- cp[i]
    out[i] <- if (ch == 34L) "\\\"" else if (ch == 92L) "\\\\" else if (ch == 10L) "\\n" else if (ch == 13L) "\\r" else if (ch == 9L) "\\t" else if (ch < 32L || (ch > 126L && ch < 65536L)) sprintf("\\u%04x", ch) else if (ch >= 65536L) {
      v <- ch - 65536L
      sprintf("\\u%04x\\u%04x", 55296L + v %/% 1024L, 56320L + v %% 1024L)
    } else intToUtf8(ch)
  }
  paste0("\"", paste(out, collapse = ""), "\"")
}

# One frame line; what the cell printed so far is flushed first, so the frame keeps its place after it.
write_frame <- function(json) {
  try(flush(stdout()), silent = TRUE)
  cat(MARKER, json, "\n", sep = "", file = FRAMES)
  flush(FRAMES)
}

emit <- function(id_token, payload) {
  fields <- vapply(names(payload), function(key) paste0(json_string(key), ":", json_value(payload[[key]])), character(1))
  write_frame(paste0("{\"id\":", id_token, if (length(fields) > 0L) "," else "", paste(fields, collapse = ","), "}"))
}

# The run in flight: its id token, figure size, and the figure state of its device.
run <- new.env(parent = emptyenv())
run$id <- NULL

emit_part <- function(part) {
  if (is.null(run$id)) return(invisible())
  write_frame(paste0("{\"id\":", run$id, ",\"part\":", unclass(json_object(part)), "}"))
}

# Figures. Cells draw on a png device that keeps a display list, opened by options(device) whenever a cell draws without one. A page is sent
# as an image part by flush_plot: when a new page starts (the plot.new and grid.newpage hooks), before a printed value, and when the cell ends.
# The page is replayed onto its own png file, so the device the cell draws on stays as it is.
open_device <- function(...) {
  size <- run$size
  res <- min(160, floor(2000 / max(size)))
  grDevices::png(tempfile("labshelf-device-", fileext = ".png"), width = size[["width"]], height = size[["height"]], units = "in", res = res, bg = "transparent")
  grDevices::dev.control("enable")
}

# The display list of the current device, or NULL when nothing is drawn; after each top-level expression it is kept as run$latest, so a page the
# cell closed with dev.off() is still sent.
current_page <- function() {
  if (grDevices::dev.cur() == 1L) return(NULL)
  page <- tryCatch(grDevices::recordPlot(), error = function(e) NULL)
  if (is.null(page) || length(page[[1]]) == 0L) NULL else page
}

render_page <- function(page) {
  file <- tempfile("labshelf-plot-", fileext = ".png")
  before <- grDevices::dev.cur()
  size <- run$size
  res <- min(160, floor(2000 / max(size)))
  grDevices::png(file, width = size[["width"]], height = size[["height"]], units = "in", res = res, bg = "transparent")
  ok <- tryCatch({ suppressWarnings(grDevices::replayPlot(page)); TRUE }, error = function(e) FALSE)
  grDevices::dev.off()
  if (before > 1L && before %in% grDevices::dev.list()) grDevices::dev.set(before)
  src <- if (ok && file.exists(file)) tryCatch(png_data_url(file), error = function(e) NULL) else NULL
  unlink(file)
  src
}

flush_plot <- function(spec = NULL) {
  if (isTRUE(run$flushing) || is.null(run$id)) return(invisible())
  run$flushing <- TRUE
  on.exit(run$flushing <- FALSE)
  page <- current_page()
  if (is.null(page)) page <- run$latest
  run$latest <- NULL
  if (is.null(page) || (!is.null(run$sent) && identical(page[[1]], run$sent))) return(invisible())
  run$sent <- page[[1]]
  if (isTRUE(run$preview) && !is.null(spec)) return(invisible())
  src <- render_page(page)
  if (is.null(src)) return(invisible())
  part <- list(kind = "image", src = src)
  if (!is.null(spec)) part$plot <- spec
  emit_part(part)
}


# Raw JSON: a value of class "labshelf_json" is written as is by emit and by json_object.
json_raw <- function(text) structure(text, class = "labshelf_json")

json_value <- function(value) if (inherits(value, "labshelf_json")) unclass(value) else json_string(value)

# A named list of values (raw JSON or character) as a JSON object.
json_object <- function(fields) {
  parts <- vapply(names(fields), function(key) paste0(json_string(key), ":", json_value(fields[[key]])), character(1))
  json_raw(paste0("{", paste(parts, collapse = ","), "}"))
}

json_array <- function(values) json_raw(paste0("[", paste(vapply(values, json_value, character(1)), collapse = ","), "]"))

# Numbers to 4 significant digits; NA, NaN and infinite values are null, and -0 is 0.
json_numbers <- function(x) {
  x <- signif(as.numeric(x), 4)
  finite <- is.finite(x)
  x[finite & x == 0] <- 0
  out <- rep("null", length(x))
  out[finite] <- formatC(x[finite], digits = 4, format = "g")
  json_raw(paste0("[", paste(trimws(out), collapse = ","), "]"))
}


BASE64 <- strsplit("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", "")[[1]]

# Vectorised base64 of a raw vector.
base64 <- function(bytes) {
  n <- length(bytes)
  if (n == 0L) return("")
  pad <- (3L - n %% 3L) %% 3L
  b <- matrix(c(as.integer(bytes), integer(pad)), nrow = 3L)
  b1 <- b[1L, ]; b2 <- b[2L, ]; b3 <- b[3L, ]
  idx <- rbind(
    bitwShiftR(b1, 2L),
    bitwOr(bitwShiftL(bitwAnd(b1, 3L), 4L), bitwShiftR(b2, 4L)),
    bitwOr(bitwShiftL(bitwAnd(b2, 15L), 2L), bitwShiftR(b3, 6L)),
    bitwAnd(b3, 63L)
  )
  chars <- BASE64[as.vector(idx) + 1L]
  if (pad > 0L) chars[(length(chars) - pad + 1L):length(chars)] <- "="
  paste(chars, collapse = "")
}

png_data_url <- function(file) {
  bytes <- readBin(file, "raw", file.info(file)$size)
  paste0("data:image/png;base64,", base64(bytes))
}

# The labshelf-plot spec JSON for a ggplot made only of line, path and point layers on one panel with continuous
# identity or log10 axes and one colour per group; NULL otherwise or on any error.
ggplot_spec <- function(value) {
  if (!inherits(value, "ggplot") || !requireNamespace("ggplot2", quietly = TRUE)) return(NULL)
  tryCatch(build_ggplot_spec(value), error = function(e) NULL)
}

build_ggplot_spec <- function(value) {
  b <- ggplot2::ggplot_build(value)
  layers <- b$plot$layers
  if (length(layers) == 0L || length(layers) != length(b$data)) return(NULL)
  axis_log <- function(scales) {
    if (length(scales) != 1L) return(NA)
    scale <- scales[[1L]]
    if (!inherits(scale, "ScaleContinuous")) return(NA)
    trans <- if (is.function(scale$get_transformation)) scale$get_transformation() else scale$trans
    name <- trans$name
    if (identical(name, "identity")) return(FALSE)
    if (name %in% c("log-10", "log10")) return(TRUE)
    NA
  }
  log_x <- axis_log(b$layout$panel_scales_x)
  log_y <- axis_log(b$layout$panel_scales_y)
  if (is.na(log_x) || is.na(log_y)) return(NULL)
  traces <- list()
  for (i in seq_along(layers)) {
    geom <- layers[[i]]$geom
    type <- if (inherits(geom, "GeomLine")) "line" else if (inherits(geom, "GeomPath")) "path" else if (inherits(geom, "GeomPoint")) "points" else return(NULL)
    data <- b$data[[i]]
    if (nrow(data) == 0L) next
    if (nlevels(as.factor(data$PANEL)) != 1L) return(NULL)
    x <- if (log_x) 10^data$x else data$x
    y <- if (log_y) 10^data$y else data$y
    group <- if (is.null(data$group)) rep(-1L, nrow(data)) else data$group
    for (g in sort(unique(group))) {
      rows <- which(group == g)
      colours <- unique(data$colour[rows])
      if (length(colours) > 1L) return(NULL)
      if (type == "line") rows <- rows[order(x[rows])]
      trace <- list(type = if (type == "points") "points" else "line")
      if (length(colours) == 1L && !is.na(colours)) {
        rgb <- grDevices::col2rgb(colours)
        trace$color <- sprintf("#%02x%02x%02x", rgb[1L], rgb[2L], rgb[3L])
      }
      trace$x <- json_numbers(x[rows])
      trace$y <- json_numbers(y[rows])
      traces[[length(traces) + 1L]] <- json_object(trace)
    }
  }
  if (length(traces) == 0L) return(NULL)
  labels <- if (exists("get_labs", envir = asNamespace("ggplot2"), inherits = FALSE)) getExportedValue("ggplot2", "get_labs")(value) else value$labels
  label <- function(key) {
    text <- labels[[key]]
    if (is.character(text) && length(text) == 1L && !is.na(text) && nzchar(text)) text else NULL
  }
  axis <- function(key, log) {
    fields <- list()
    if (!is.null(label(key))) fields$label <- label(key)
    if (log) fields$log <- json_raw("true")
    json_object(fields)
  }
  spec <- list(v = json_raw("1"), dim = json_raw("2"))
  if (!is.null(label("title"))) spec$title <- label("title")
  spec$axes <- json_object(list(x = axis("x", log_x), y = axis("y", log_y)))
  spec$traces <- json_array(traces)
  unclass(json_object(spec))
}

# The figure size in inches from the request's option lines `#| fig-width:` and `#| fig-height:` (Quarto's options), else 6.4 by 4.8.
# A size outside 1 to 40 inches is ignored.
fig_size <- function(options) {
  size <- c(width = 6.4, height = 4.8)
  for (key in names(size)) {
    found <- regmatches(options, regexec(paste0("(?m)^#\\|\\s*fig-", key, ":\\s*([0-9]*\\.?[0-9]+)\\s*$"), options, perl = TRUE))[[1]]
    value <- if (length(found) == 2L) suppressWarnings(as.numeric(found[2L])) else NA
    if (!is.na(value) && value >= 1 && value <= 40) size[[key]] <- value
  }
  size
}

# A data frame as a Markdown pipe table of at most `rows` rows; NULL when it has no columns.
md_table <- function(data, rows = 50L) {
  data <- as.data.frame(data, stringsAsFactors = FALSE)
  if (ncol(data) == 0L) return(NULL)
  shown <- utils::head(data, rows)
  cell <- function(x) gsub("|", "\\|", gsub("[\r\n]+", " ", clean_utf8(x)), fixed = TRUE)
  cols <- lapply(shown, function(column) cell(format(column, trim = TRUE)))
  header <- paste0("| ", paste(cell(names(data)), collapse = " | "), " |")
  rule <- paste0("|", paste(rep("---", ncol(data)), collapse = "|"), "|")
  body <- if (nrow(shown) == 0L) character(0) else vapply(seq_len(nrow(shown)), function(i) paste0("| ", paste(vapply(cols, `[`, "", i), collapse = " | "), " |"), "")
  list(text = paste(c(header, rule, body), collapse = "\n"), more = nrow(data) - nrow(shown))
}

send_table <- function(table) {
  emit_part(list(kind = "table", text = table$text))
  if (table$more > 0L) cat("… ", table$more, " more rows\n", sep = "")
}

# A plotly htmlwidget of scatter traces as a labshelf-plot spec, drawn with base graphics for its PNG; FALSE when it has other traces.
rgb_hex <- function(colour) {
  if (!is.character(colour) || length(colour) != 1L) return(NULL)
  numbers <- regmatches(colour, regexec("^rgba?\\(([0-9.]+),\\s*([0-9.]+),\\s*([0-9.]+)", colour))[[1]]
  if (length(numbers) == 4L) return(sprintf("#%02x%02x%02x", as.integer(numbers[2]), as.integer(numbers[3]), as.integer(numbers[4])))
  rgb <- tryCatch(grDevices::col2rgb(colour), error = function(e) NULL)
  if (is.null(rgb)) NULL else sprintf("#%02x%02x%02x", rgb[1L], rgb[2L], rgb[3L])
}

show_plotly <- function(widget) {
  built <- tryCatch(plotly::plotly_build(widget)$x, error = function(e) NULL)
  traces <- built$data
  if (is.null(traces) || length(traces) == 0L) return(FALSE)
  numeric_trace <- function(t) identical(t$type %||% "scatter", "scatter") && is.numeric(unlist(t$x)) && is.numeric(unlist(t$y))
  if (!all(vapply(traces, numeric_trace, logical(1)))) return(FALSE)
  title_of <- function(axis) { text <- axis$title$text %||% axis$title; if (is.character(text) && length(text) == 1L && nzchar(text)) text else NULL }
  xs <- unlist(lapply(traces, function(t) unlist(t$x))); ys <- unlist(lapply(traces, function(t) unlist(t$y)))
  graphics::plot(range(xs, finite = TRUE), range(ys, finite = TRUE), type = "n", xlab = title_of(built$layout$xaxis) %||% "", ylab = title_of(built$layout$yaxis) %||% "", main = title_of(built$layout) %||% "")
  specs <- lapply(traces, function(t) {
    colour <- rgb_hex(t$line$color %||% t$marker$color) %||% "#1f77b4"
    points <- !grepl("lines", t$mode %||% "lines")
    x <- as.numeric(unlist(t$x)); y <- as.numeric(unlist(t$y))
    if (points) graphics::points(x, y, col = colour, pch = 19) else graphics::lines(x, y, col = colour)
    trace <- list(type = if (points) "points" else "line", color = colour, x = json_numbers(x), y = json_numbers(y))
    if (is.character(t$name) && length(t$name) == 1L && nzchar(t$name)) trace$name <- t$name
    json_object(trace)
  })
  axis <- function(name) { text <- title_of(built$layout[[name]]); json_object(if (is.null(text)) list() else list(label = text)) }
  spec <- list(v = json_raw("1"), dim = json_raw("2"), axes = json_object(list(x = axis("xaxis"), y = axis("yaxis"))), traces = json_array(specs))
  if (!is.null(title_of(built$layout))) spec$title <- title_of(built$layout)
  flush_plot(unclass(json_object(spec)))
  TRUE
}

`%||%` <- function(a, b) if (is.null(a)) b else a

# An htmlwidget needs a browser: a DT table shows its data as a table, a plotly figure of scatter traces is drawn, anything else says why it is not shown.
show_widget <- function(widget) {
  if (inherits(widget, "datatables") && is.data.frame(widget$x$data)) {
    table <- md_table(widget$x$data)
    if (!is.null(table)) { send_table(table); return(invisible()) }
  }
  if (inherits(widget, "plotly") && requireNamespace("plotly", quietly = TRUE) && isTRUE(show_plotly(widget))) return(invisible())
  kind <- setdiff(class(widget), c("htmlwidget", "list"))[1L]
  emit_part(list(kind = "stream", name = "stderr", text = paste0("A ", kind, " htmlwidget needs a browser, so a note cannot show it.\n")))
}

# A visible value as the console shows it, with figures and Markdown tables as parts. A preview with a ggplot spec answers the spec only.
show_value <- function(value, last) {
  if (inherits(value, "ggplot")) {
    spec <- ggplot_spec(value)
    if (isTRUE(run$preview) && last && !is.null(spec)) { run$spec <- spec; return(invisible()) }
    flush_plot()
    print(value)
    flush_plot(spec)
    return(invisible())
  }
  flush_plot()
  if (inherits(value, "knitr_kable") && isTRUE(attr(value, "format") %in% c("pipe", "markdown"))) {
    lines <- as.character(value)
    rows <- lines[startsWith(trimws(lines), "|")]
    if (length(rows) >= 2L) {
      other <- lines[!startsWith(trimws(lines), "|") & nzchar(trimws(lines))]
      if (length(other) > 0L) cat(other, sep = "\n")
      emit_part(list(kind = "table", text = paste(rows, collapse = "\n")))
      return(invisible())
    }
  }
  if (inherits(value, "htmlwidget")) return(show_widget(value))
  print(value)
  invisible()
}

# The calls of the cell's frames when an error was raised, innermost first and numbered as traceback() does (the outermost is 1); empty for an error at the top level.
# The frames from the driver's own eval up are dropped, and so are the condition handlers after the call that raised it.
cell_calls <- function(calls) {
  texts <- vapply(calls, function(call) paste(deparse(call, nlines = 1L, width.cutoff = 100L), collapse = ""), "")
  top <- max(c(0L, which(startsWith(texts, "eval(exprs[[i]], envir = .GlobalEnv"))))
  texts <- texts[seq_along(texts) > top]
  end <- which(texts %in% c(".handleSimpleError(function (e) ", "h(simpleError(msg, call))") | startsWith(texts, ".handleSimpleError(") | startsWith(texts, "h(simpleError(") | startsWith(texts, "(function (e) ") | startsWith(texts, ".signalSimpleWarning("))
  if (length(end) > 0L) texts <- texts[seq_len(min(end) - 1L)]
  # A stop() at the top level has the call of stop() alone: no traceback.
  if (length(texts) <= 1L) return(character(0))
  rev(texts)
}

# The error as R's console prints it: "Error in <call> : <message>", or "Error: <message>" when the error was raised by the
# cell's top level, then the traceback of its calls; the install.packages command is appended when the error is a missing package.
error_message <- function(e, calls = list()) {
  message <- clean_utf8(conditionMessage(e))
  call <- conditionCall(e)
  call_text <- if (is.null(call)) "" else clean_utf8(paste(deparse(call, nlines = 1L), collapse = ""))
  internal <- !nzchar(call_text) || startsWith(call_text, "eval(exprs[[i]], envir = .GlobalEnv") || startsWith(call_text, "parse(text = code") || startsWith(call_text, "withVisible(")
  pkg <- NULL
  if (inherits(e, "packageNotFoundError") && is.character(e$package) && length(e$package) == 1L) {
    pkg <- e$package
  } else {
    found <- regmatches(message, regexec("there is no package called [‘'\"]([^’'\"]+)[’'\"]", message, useBytes = TRUE))[[1]]
    if (length(found) == 2L) pkg <- found[2L]
  }
  text <- if (internal) paste0("Error: ", message) else paste0("Error in ", call_text, " : ", message)
  frames <- cell_calls(calls)
  if (length(frames) > 0L) text <- paste0(text, "\nTraceback:\n", paste0(rev(seq_along(frames)), ": ", frames, collapse = "\n"))
  if (is.null(pkg)) text else paste0(text, "\nInstall it with: install.packages(\"", pkg, "\")")
}

warning_line <- function(w) {
  call <- conditionCall(w)
  call_text <- if (is.null(call)) "" else clean_utf8(paste(deparse(call, nlines = 1L), collapse = ""))
  internal <- !nzchar(call_text) || startsWith(call_text, "eval(exprs[[i]], envir = .GlobalEnv") || startsWith(call_text, "withVisible(")
  if (internal) paste0("Warning: ", clean_utf8(conditionMessage(w))) else paste0("Warning in ", call_text, " : ", clean_utf8(conditionMessage(w)))
}

# Evaluates the code in the global environment, one top-level expression at a time, as described at the top. Messages are stderr parts in
# their place; warnings go beside the payload, never into the output, unless options(warn) makes them errors (2) or hides them (< 0).
# The working directory is the note's folder again after the cell: setwd() does not carry over to later cells.
run_cell <- function(code, preview = FALSE, options = "") {
  warnings_seen <- character(0)
  failure <- NULL
  calls <- list()
  run$preview <- preview
  run$size <- fig_size(options)
  run$sent <- NULL
  run$latest <- NULL
  run$spec <- NULL
  wd <- getwd()
  sinks <- sink.number()
  open_device()
  handled <- function(expr) {
    withCallingHandlers(expr,
      warning = function(w) {
        level <- getOption("warn", 0)
        if (is.numeric(level) && level >= 2) return()
        if (!is.numeric(level) || level >= 0) warnings_seen <<- c(warnings_seen, warning_line(w))
        invokeRestart("muffleWarning")
      },
      message = function(m) {
        emit_part(list(kind = "stream", name = "stderr", text = clean_utf8(conditionMessage(m))))
        invokeRestart("muffleMessage")
      },
      error = function(e) { calls <<- sys.calls() })
  }
  tryCatch({
    exprs <- parse(text = code, keep.source = FALSE)
    for (i in seq_along(exprs)) {
      result <- handled(withVisible(eval(exprs[[i]], envir = .GlobalEnv)))
      run$latest <- current_page() %||% run$latest
      if (result$visible) handled(show_value(result$value, i == length(exprs)))
    }
  },
  error = function(e) { failure <<- error_message(e, calls) },
  interrupt = function(i) { failure <<- "Interrupted" })
  # Figures drawn before an error, or on a device the cell closed, are still sent.
  tryCatch(flush_plot(), error = function(e) NULL, interrupt = function(i) NULL)
  grDevices::graphics.off()
  if (!identical(getwd(), wd)) {
    setwd(wd)
    warnings_seen <- c(warnings_seen, "Warning: setwd() was undone after the cell; every cell runs in the note's folder.")
  }
  if (WINDOWS && sink.number() > sinks) {
    for (k in seq_len(sink.number() - sinks)) sink()
    warnings_seen <- c(warnings_seen, "Warning: a sink() left open by the cell was closed.")
  }
  payload <- if (!is.null(failure)) list(error = failure) else if (!is.null(run$spec)) list(plot = run$spec) else list()
  if (length(warnings_seen) > 0L) payload$warnings <- json_array(warnings_seen)
  payload
}

# A param name must be a plain identifier, and must not be one of the driver's own names or a name of base R (T, F, pi, c…), which it would hide.
invalid_param_name <- function(params) {
  for (name in names(params)) {
    if (!grepl("^[A-Za-z][A-Za-z0-9_]*$", name, perl = TRUE) || name %in% ls(driver, all.names = TRUE)) return(name)
    if (exists(name, envir = baseenv(), inherits = FALSE)) return(paste0(name, ": it would hide R's own ", name))
  }
  NULL
}

MAX_VARIABLES <- 200L

cut_text <- function(text, limit) if (nchar(text, type = "chars") <= limit) text else paste0(substr(text, 1L, limit - 1L), "\u2026")

summarise <- function(value) {
  if (is.data.frame(value) || is.matrix(value)) return(paste0(nrow(value), " \u00d7 ", ncol(value)))
  if (is.atomic(value) && length(value) == 1L) return(paste(format(value), collapse = " "))
  paste("length", length(value))
}

# The global environment holds only the user's names: the driver's own live in this private environment, and dot names are skipped.
list_variables <- function() {
  names <- sort(method = "radix", Filter(function(name) !tryCatch(is.function(get(name, envir = .GlobalEnv)), error = function(e) FALSE), ls(.GlobalEnv)))
  shown <- head(names, MAX_VARIABLES)
  entries <- lapply(shown, function(name) {
    value <- tryCatch(get(name, envir = .GlobalEnv), error = function(e) NULL)
    kind <- tryCatch(class(value)[1L], error = function(e) "?")
    summary <- tryCatch(summarise(value), error = function(e) "?")
    json_object(list(name = name, type = cut_text(kind, 40L), summary = cut_text(summary, 80L)))
  })
  list(variables = json_array(entries), truncated = json_raw(if (length(names) > MAX_VARIABLES) "true" else "false"))
}

request_connection <- function() {
  if (nzchar(REQUEST_FD) && !WINDOWS) fifo(paste0("/dev/fd/", REQUEST_FD), open = "r", blocking = TRUE) else file("stdin", open = "r")
}

main <- function() {
  con <- request_connection()
  options(device = open_device)
  setHook("before.plot.new", function(...) flush_plot())
  setHook("before.grid.newpage", function(...) flush_plot())
  write_frame("{\"ready\":true}")
  repeat {
    # An interrupt that arrives between runs (a run that answered just as it was stopped) is dropped here.
    line <- tryCatch(readLines(con, n = 1L, warn = FALSE, encoding = "UTF-8"), interrupt = function(i) "")
    if (length(line) == 0L) break
    if (!nzchar(trimws(line))) next
    tryCatch(Sys.sleep(0), interrupt = function(i) NULL)
    request <- tryCatch(parse_json_line(line), error = function(e) NULL)
    if (is.list(request) && isTRUE(request$variables) && is.numeric(request$id)) {
      emit(format(request$id, scientific = FALSE), list_variables())
      next
    }
    if (!is.list(request) || is.null(request$id) || !is.numeric(request$id) || !is.character(request$code)) next
    id_token <- format(request$id, scientific = FALSE)
    params <- if (is.list(request$params)) request$params else list()
    rejected <- invalid_param_name(params)
    if (!is.null(rejected)) {
      emit(id_token, list(error = paste("Invalid parameter name", rejected)))
      next
    }
    # Values come from the parsed JSON and are assigned as data, never evaluated.
    for (name in names(params)) assign(name, params[[name]], envir = .GlobalEnv)
    options_text <- if (is.character(request$options) && length(request$options) == 1L) request$options else ""
    run$id <- id_token
    payload <- tryCatch(run_cell(request$code, isTRUE(request$preview), options_text),
      error = function(e) list(error = paste("The R driver failed:", clean_utf8(conditionMessage(e)))),
      interrupt = function(i) list(error = "Interrupted"))
    run$id <- NULL
    emit(id_token, payload)
  }
}

main()
})
