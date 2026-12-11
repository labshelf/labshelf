(* Persistent cell driver: reads one JSON request {id, code, params?, preview?} per stdin line and keeps one session (the Global` context) for the life of the process.
   Params become Global` symbols before the cell runs. A Manipulate last value gives a PNG frame at the requested values plus its controls.
   A Graphics or Graphics3D last value, or a Manipulate frame that renders to one, answers {text: PNG data URL, plot?: labshelf-plot spec JSON}.
   With preview: true, such a value that yields a spec answers the spec alone and the PNG is not rendered; anything else answers as without preview.
   Every line the driver writes for the host starts with the marker "\u0001LABSHELF:<nonce>\u0001" (the nonce comes in LABSHELF_FRAME), so printed
   text can never pass for one. A frame is {ready: true} once at startup; {id, part} for a part of run id sent as it happens (Print sends
   {kind: "stream", name: "stdout", text} in one-line form, or {kind: "image", src, plot?} for a graphic, and a Dataset value sends {kind: "table", text});
   or the response {id, text|latex|image|error, plot?, controls?, warnings?} that ends request id; other output the cell writes goes to stdout before it.
   A run stops when the file LABSHELF_ABORT_FILE appears (a cancel or a timeout of the host): a scheduled task aborts it and the session lives on.
   Input[] and InputString[] fail at once: stdin is the request channel.
   Messages beside a result are warnings, one message per entry; the cell is an error only when there is no result.
   A math request is the line {id, math: {op, tex}} with op eval, numeric, solve or check and tex already normalised by the host. Its response is
   {id, math: {state, latex?, readAs, rewrites, messages, counterexample?, condition?}} with state value, proved, sampled, differs, conditional, unread
   or failed; counterexample is {point: {name: number}, lhs, rhs}. The host replaces rewrites with the ones its normaliser applied.
   A variables request is the line {id, variables: true}; its response is {id, variables: [{name, type, summary}], truncated}, read from the
   Global` symbols that have an own value, without evaluating them again.
   The math evaluators live in mathDriver.wl, loaded from beside this file, so every build that copies this driver copies that one too.
   Run as: WolframKernel -noprompt -script cellDriver.wl. wolframscript -file cannot host it: wolframscript reads all of stdin
   up to end of file before it starts the script, so the kernel next to wolframscript is launched directly. *)

$CharacterEncoding = "UTF-8";
$HistoryLength = 0;

(* The driver's own symbols live in their own context so a cell that defines "emit" or "line" cannot break the loop. *)
Begin["LabshelfDriver`"];

sentinel = FromCharacterCode[1] <> "LABSHELF:" <> Replace[Environment["LABSHELF_FRAME"], Except[_String] -> ""] <> FromCharacterCode[1];
abortFile = Environment["LABSHELF_ABORT_FILE"];
Quiet[SetEnvironment[{"LABSHELF_FRAME" -> None, "LABSHELF_ABORT_FILE" -> None}]];

(* The request in flight: its id (None between requests). The abort task only acts while one runs. *)
runId = None;

readText[file_] := Module[{text = Quiet[Import[file, "Text", CharacterEncoding -> "UTF-8"]]},
  Quiet[DeleteFile[file]];
  If[StringQ[text], text, ""]
];

(* The printed text ends its line first so the sentinel always starts one. *)
emit[id_, payload_Association, printed_String] := (
  If[printed =!= "",
    WriteString["stdout", printed, If[StringEndsQ[printed, "\n"], "", "\n"]]
  ];
  writeFrame[Join[<|"id" -> id|>, payload]]
);

(* ExportString gives UTF-8 bytes as characters for non-ASCII text; decode them so the output stream encodes them once. *)
writeFrame[payload_Association] := (
  WriteString["stdout", sentinel, FromCharacterCode[ToCharacterCode[ExportString[payload, "RawJSON", "Compact" -> True]], "UTF-8"], "\n"];
  Quiet[Flush["stdout"]]
);

(* A part of the request in flight, sent at once so it shows while the cell runs. *)
emitPart[part_Association] := If[IntegerQ[runId], writeFrame[<|"id" -> runId, "part" -> part|>]];

(* Messages show their arguments as one line of input text instead of two-dimensional output. *)
oneLine[HoldForm[expr_]] := ToString[Unevaluated[expr], InputForm];
oneLine[expr_] := ToString[expr, InputForm];

(* A param name is a plain symbol name: no context mark, nothing ToExpression could read as code. *)
validName[name_] := StringQ[name] && StringMatchQ[name, RegularExpression["[A-Za-z][A-Za-z0-9]*"]];

(* The name is checked first, so parsing it yields exactly one Global` symbol; the value is the RawJSON value, never parsed. *)
setParam[name_String, value_] := Replace[ToExpression["Global`" <> name, InputForm, Hold], Hold[s_Symbol] :> (s = value)];

(* JSON numbers: integers stay integers, other exact numbers become reals. *)
jsonNumber[x_] := If[IntegerQ[x], x, N[x]];
jsonValue[x_] := Which[NumericQ[x], jsonNumber[x], StringQ[x] || BooleanQ[x], x, True, ToString[x, InputForm]];

(* One control spec, held: <|"symbol" -> Hold[sym], "initial" -> value, "control" -> CellControl|>, or Throw[spec text, unsupported]. *)
slider[Hold[v_Symbol], init_, min_, max_, step_] := If[NumericQ[min] && NumericQ[max] && (step === None || NumericQ[step]) && NumericQ[init],
  <|"symbol" -> Hold[v], "initial" -> init, "control" -> Join[
    <|"name" -> SymbolName[Unevaluated[v]], "kind" -> "slider", "min" -> jsonNumber[min], "max" -> jsonNumber[max]|>,
    If[step === None, <||>, <|"step" -> jsonNumber[step]|>], <|"value" -> jsonNumber[init]|>]|>,
  $Failed];
choice[Hold[v_Symbol], init_, choices_List] := <|"symbol" -> Hold[v], "initial" -> init, "choices" -> choices, "control" ->
  If[choices === {True, False},
    <|"name" -> SymbolName[Unevaluated[v]], "kind" -> "checkbox", "value" -> init|>,
    <|"name" -> SymbolName[Unevaluated[v]], "kind" -> "select", "choices" -> jsonValue /@ choices, "value" -> jsonValue[init]|>]|>;
SetAttributes[control, HoldAll];
control[{v_Symbol, min_, max_}] := slider[Hold[v], min, min, max, None];
control[{v_Symbol, min_, max_, step_}] /; ! ListQ[Unevaluated[min]] := slider[Hold[v], min, min, max, step];
control[{{v_Symbol, init_, ___}, min_, max_}] /; ! ListQ[Unevaluated[min]] := slider[Hold[v], init, min, max, None];
control[{{v_Symbol, init_, ___}, min_, max_, step_}] := slider[Hold[v], init, min, max, step];
control[{v_Symbol, choices_List}] := With[{c = choices}, If[c === {}, $Failed, choice[Hold[v], First[c], c]]];
control[{{v_Symbol, init_, ___}, choices_List}] := choice[Hold[v], init, choices];
control[_] := $Failed;
(* A control the note cannot draw (Locator, a 2D slider, …) keeps its initial value, or its lower corner, and the cell gets a warning. *)
SetAttributes[fixedControl, HoldAll];
fixedControl[{{v_Symbol, init_, ___}, ___}] := <|"symbol" -> Hold[v], "initial" -> init, "fixed" -> SymbolName[Unevaluated[v]]|>;
fixedControl[{v_Symbol, min_List, ___}] := <|"symbol" -> Hold[v], "initial" -> min, "fixed" -> SymbolName[Unevaluated[v]]|>;
fixedControl[_] := $Failed;
parseControl[Hold[spec_]] := With[{parsed = control[spec]},
  Which[
    AssociationQ[parsed], parsed,
    AssociationQ[fixedControl[spec]], fixedControl[spec],
    True, Throw["Unsupported Manipulate control " <> ToString[Unevaluated[spec], InputForm], unsupported]]];

(* A requested value replaces the initial one; for a select or checkbox it must be one of the choices (matched by its JSON form). *)
requested[c_Association, _] /; KeyExistsQ[c, "fixed"] := c["initial"];
requested[c_Association, params_Association] := With[{name = c["control"]["name"]},
  Which[
    ! KeyExistsQ[params, name], c["initial"],
    KeyExistsQ[c, "choices"], SelectFirst[c["choices"], jsonValue[#] === params[name] &, c["initial"]],
    True, params[name]
  ]];

(* The front end that rasterises follows the system appearance, so in dark mode it draws light ink on a dark ground; plots are stored
   with dark ink on a transparent ground (the notes invert them in dark themes), so the light appearance is set once before the first PNG. *)
lightSet = False;
useLight[] := If[! lightSet, lightSet = True; Quiet[UsingFrontEnd[SetOptions[$FrontEndSession, LightDark -> "Light"]]]];

(* A graphic without its own ImageSize is drawn at most 360 by 260 points, so a square Graphics is not as tall as the note is wide. *)
sizedGraphic[g : (_Graphics | _Graphics3D)] := If[MatchQ[Lookup[Options[g], ImageSize, Automatic], Automatic], Show[g, ImageSize -> {UpTo[360], UpTo[260]}], g];
sizedGraphic[Legended[g : (_Graphics | _Graphics3D), rest___]] := Legended[sizedGraphic[g], rest];
sizedGraphic[other_] := other;

(* The frame is rebuilt from its pixels and written without metadata, so the same values give the same bytes (Export adds a dated exif profile).
   The rebuilt image keeps the frame's colour space: without one its fourth channel is not read as alpha, and the transparent ground turns black. *)
pngBytes[expr_] := Module[{raw, image, bytes},
  raw = (useLight[]; ImportByteArray[ExportByteArray[sizedGraphic[expr], "PNG", Background -> None], "PNG"]);
  image = Image[ImageData[raw, "Byte"], "Byte", ColorSpace -> ImageColorSpace[raw]];
  bytes = Quiet[ExportByteArray[image, "PNG", IncludeMetaInformation -> None]];
  If[ByteArrayQ[bytes], bytes, ExportByteArray[image, "PNG"]]
];

(* labshelf-plot v1 spec of a graphic (see packages/core/src/qmd/item/plotSpec.ts). Any shape it cannot map throws to specTag, which means no spec. *)
noSpec[] := Throw[None, specTag];
plotContainer = Annotation | Tooltip | Style | StatusArea | Mouseover | Hyperlink | EventHandler | GraphicsGroup;
plotDirective = _RGBColor | _Hue | _GrayLevel | _CMYKColor | _Opacity | _Thickness | _AbsoluteThickness | _PointSize | _AbsolutePointSize |
  _Dashing | _AbsoluteDashing | _Directive | _EdgeForm | _FaceForm | _Arrowheads | _CapForm | _JoinForm |
  _Specularity | _Glow | (Lighting -> _);
containerQ[e_] := MatchQ[Head[e], plotContainer] && Length[e] >= 1;

(* A coordinate rounded to 4 significant digits (a zero stays 0), or Null when it is not a finite real. *)
round4[x_] := With[{n = Quiet[N[x]]}, Which[
  Head[n] =!= Real, Null,
  n == 0, 0,
  True, N[Round[n, 10^(Floor[Log10[Abs[n]]] - 3)]]
]];

pointQ[p_, d_] := ListQ[p] && Length[p] == d && NoneTrue[p, ListQ];
pointRows[pts_, d_] := If[ListQ[pts] && AllTrue[pts, pointQ[#, d] &], pts, noSpec[]];
segmentsQ[pts_] := ListQ[pts] && pts =!= {} && AllTrue[pts, ListQ[#] && # =!= {} && ListQ[First[#]] &];
axisNames[d_] := Take[{"x", "y", "z"}, d];
columns[rows_, d_] := AssociationThread[axisNames[d], If[rows === {}, ConstantArray[{}, d], Transpose[rows]]];

(* The colour the directives seen so far in the enclosing lists give the next primitive, as #rrggbb, or None. *)
traceColor = None;
hexColor[c_] := With[{rgb = Quiet[ColorConvert[c, "RGB"]]},
  If[MatchQ[rgb, _RGBColor] && Length[rgb] >= 3 && AllTrue[Take[List @@ rgb, 3], NumericQ],
    "#" <> StringJoin[IntegerString[Clip[Round[255 N[#]], {0, 255}], 16, 2] & /@ Take[List @@ rgb, 3]], None]];
setColor[dir_] := With[{colors = Cases[{dir}, c : (_RGBColor | _Hue | _GrayLevel | _CMYKColor) :> c, {0, Infinity}]},
  If[colors =!= {}, With[{hex = hexColor[Last[colors]]}, If[StringQ[hex], traceColor = hex]]]];
colored[trace_Association] := If[StringQ[traceColor], Append[trace, "color" -> traceColor], trace];

(* Line[{seg1, seg2, ...}] is one trace with the segments joined by a Null point; a non-finite coordinate is Null. *)
lineTrace[pts_, d_] := Module[{rows},
  rows = If[segmentsQ[pts],
    With[{segs = pointRows[#, d] & /@ pts}, Join @@ Riffle[segs, ConstantArray[{ConstantArray[Null, d]}, Length[segs] - 1]]],
    pointRows[pts, d]];
  If[rows =!= {}, Sow[colored[Join[<|"type" -> "line"|>, columns[Map[round4, rows, {2}], d]]]]]
];
(* A point with a coordinate that is not a finite real is dropped. *)
pointsTrace[p_, d_] := Module[{rows},
  rows = Select[Map[round4, If[pointQ[p, d], {p}, pointRows[p, d]], {2}], FreeQ[#, Null] &];
  If[rows =!= {}, Sow[colored[Join[<|"type" -> "points"|>, columns[rows, d]]]]]
];

(* Explicit primitives (2D after Normal, 3D outside a GraphicsComplex with polygons): Line and Point only. A directive colours the
   primitives after it in its own list, so each list keeps its own colour. *)
walkPrims[l_List, d_] := Block[{traceColor = traceColor}, Scan[walkPrims[#, d] &, l]];
walkPrims[e_?containerQ, d_] := walkPrims[First[e], d];
walkPrims[dir : plotDirective, _] := setColor[dir];
walkPrims[Line[pts_, ___], d_] := lineTrace[pts, d];
walkPrims[Point[p_, ___], d_] := pointsTrace[p, d];
walkPrims[_, _] := noSpec[];

(* Index lists of a polygon inside a GraphicsComplex, fanned into 0-based triangles. *)
polygonIndices[idx_] := Which[VectorQ[idx, IntegerQ], {idx}, ListQ[idx] && AllTrue[idx, VectorQ[#, IntegerQ] &], idx, True, noSpec[]];
fanFaces[ix_List, n_] := If[Length[ix] < 3 || Min[ix] < 1 || Max[ix] > n, noSpec[],
  Table[{ix[[1]], ix[[i]], ix[[i + 1]]} - 1, {i, 2, Length[ix] - 1}]];
meshFaces[l_List, n_] := Scan[meshFaces[#, n] &, l];
meshFaces[e_?containerQ, n_] := meshFaces[First[e], n];
meshFaces[plotDirective, _] := Null;
meshFaces[_Line, _] := Null;
meshFaces[Polygon[idx_, ___], n_] := Sow[Join @@ (fanFaces[#, n] &) /@ polygonIndices[idx]];
meshFaces[_, _] := noSpec[];
meshTrace[v_, prims_] := Module[{faces, vertices},
  If[! (MatrixQ[v] && Last[Dimensions[v]] == 3), noSpec[]];
  faces = Join @@ Reap[meshFaces[prims, Length[v]]][[2, All]];
  faces = Join @@ faces;
  If[faces === {} || Length[faces] > 20000, noSpec[]];
  vertices = Map[round4, v, {2}];
  If[! FreeQ[vertices, Null], noSpec[]];
  Sow[<|"type" -> "mesh", "vertices" -> vertices, "faces" -> faces|>]
];
walk3D[l_List] := Scan[walk3D, l];
walk3D[e_?containerQ] := walk3D[First[e]];
walk3D[plotDirective] := Null;
walk3D[gc : GraphicsComplex[v_, prims_, ___]] := If[FreeQ[prims, _Polygon], walkPrims[Normal[Graphics3D[gc]][[1]], 3], meshTrace[v, prims]];
walk3D[e_] := walkPrims[e, 3];

(* A label: strings as they are, Style and HoldForm unwrapped, None, Automatic or {} none, anything else its InputForm. *)
SetAttributes[heldLabel, HoldAll];
heldLabel[s_String] := s;
heldLabel[None | Automatic | {}] := None;
heldLabel[HoldForm[x_]] := heldLabel[x];
heldLabel[Style[x_, ___]] := heldLabel[x];
heldLabel[x_] := ToString[Unevaluated[x], InputForm];
label[x_] := heldLabel[x];
(* An axis label: Plot resolves Automatic (and AxesLabel -> {}) to HoldForm[var] of its plot variable, while it wraps
   every label the user gave in a HoldForm of its own (a symbol x is stored as HoldForm[HoldForm[x]]), so a bare
   HoldForm[symbol] is the resolved Automatic and gives no label. *)
axisLabel[HoldForm[_Symbol]] := None;
axisLabel[x_] := label[x];
optionValue[g_, name_] := Lookup[Cases[Options[g, name], _Rule | _RuleDelayed], name, None];

(* Consecutive line traces of one colour are one curve (Plot splits a curve at a pole or an exclusion), joined by a Null point. *)
joinLines[a_Association, b_Association, d_] := Join[a, AssociationThread[axisNames[d], (Join[a[#], {Null}, b[#]] &) /@ axisNames[d]]];
mergeLines[traces_List, d_] := Fold[
  Function[{acc, t}, If[acc =!= {} && t["type"] === "line" && Last[acc]["type"] === "line" && StringQ[Lookup[t, "color", None]] && Lookup[Last[acc], "color", None] === t["color"],
    Append[Most[acc], joinLines[Last[acc], t, d]], Append[acc, t]]], {}, traces];

(* The labels of a Legended value's line, point or swatch legend, or None. *)
legendLabels[Legended[_, legend_, ___]] := FirstCase[{legend}, (LineLegend | PointLegend | SwatchLegend)[_, labels_List, ___] :> labels, None, {0, Infinity}];
legendLabels[_] := None;
legendName[l_] := With[{text = Quiet[ToString[l, OutputForm, PageWidth -> Infinity]]}, If[StringQ[text] && text =!= "", text, None]];
(* Names each trace by its colour's legend label, when the legend has one label per distinct colour, in order of first use. *)
nameTraces[traces_List, labels_] := Module[{colors = DeleteDuplicates[Lookup[traces, "color", None]]},
  If[! ListQ[labels] || MemberQ[colors, None] || Length[colors] =!= Length[labels], traces,
    With[{names = AssociationThread[colors, legendName /@ labels]},
      (If[StringQ[names[#["color"]]], Append[#, "name" -> names[#["color"]]], #] &) /@ traces]]];

plotSpec[g_, legend_ : None] := Module[{dim = If[Head[g] === Graphics3D, 3, 2], traces, faces, title, axesOpt, labels},
  traces = Join @@ Reap[If[dim == 2, walkPrims[Normal[g][[1]], 2], walk3D[g[[1]]]]][[2]];
  traces = nameTraces[mergeLines[traces, dim], legend];
  faces = Total[Length[#["faces"]] & /@ Select[traces, #["type"] === "mesh" &]];
  If[traces === {} || faces > 20000, noSpec[]];
  title = label[optionValue[g, PlotLabel]];
  axesOpt = optionValue[g, AxesLabel];
  labels = If[ListQ[axesOpt], PadRight[Take[axesOpt, UpTo[dim]], dim, None], If[dim == 2, {axesOpt, None}, {None, None, axesOpt}]];
  Join[<|"v" -> 1, "dim" -> dim|>, If[StringQ[title], <|"title" -> title|>, <||>],
    <|"axes" -> AssociationThread[axisNames[dim], (With[{l = axisLabel[#]}, If[StringQ[l], <|"label" -> l|>, <||>]] &) /@ labels],
      "traces" -> traces|>]
];

(* The spec of the graphic a value draws (a Legended value names its traces) as JSON text decoded like emit does, or None;
   never fails the cell and never writes to stdout. *)
specJson[expr_] := Quiet[Check[With[{spec = With[{g = graphicOf[expr]}, If[g === None, None, Catch[plotSpec[g, legendLabels[expr]], specTag]]]},
  If[AssociationQ[spec], FromCharacterCode[ToCharacterCode[ExportString[spec, "RawJSON", "Compact" -> True]], "UTF-8"], None]], None]];
plotEntry[expr_] := With[{json = specJson[expr]}, If[StringQ[json], <|"plot" -> json|>, <||>]];

(* The graphic a value draws: a Graphics or Graphics3D, or the one inside Legended; None for anything else. *)
graphicOf[g : (_Graphics | _Graphics3D)] := g;
graphicOf[Legended[g : (_Graphics | _Graphics3D), ___]] := g;
graphicOf[_] := None;
plotOf[expr_] := plotEntry[expr];

pngText[expr_] := "data:image/png;base64," <> BaseEncode[pngBytes[expr]];
(* The spec JSON of the graphic a value draws, or None. *)
specOf[expr_] := specJson[expr];

(* Manipulate holds its arguments; the body is evaluated with each control symbol replaced by its value, like one frame of the live view.
   The frame rides along unrendered, so evaluate renders its PNG only when the answer needs it and builds its spec after the message capture. *)
toFrame[Manipulate[body_, rest___], params_Association] := Catch[Module[{controls, rules, frame},
  controls = parseControl /@ Cases[Hold[rest], spec_ /; ! MatchQ[Unevaluated[spec], _Rule | _RuleDelayed] :> Hold[spec]];
  rules = (Replace[#["symbol"], Hold[s_] :> (HoldPattern[s] -> #2)] &) @@@ ({#, requested[#, params]} & /@ controls);
  frame = ReleaseHold[Hold[body] /. rules];
  frameResult[<|"controls" -> (Function[c, Append[c["control"], "value" -> jsonValue[requested[c, params]]]] /@ Select[controls, KeyExistsQ[#, "control"] &]),
    "notes" -> ("The control " <> #["fixed"] <> " cannot be drawn in a note, so it stays at its initial value." & /@ Select[controls, KeyExistsQ[#, "fixed"] &])|>, frame]
], unsupported, frameResult[<|"error" -> #1|>, None] &];
toFrame[other_, _] := other;

(* Evaluates expr with Print output and messages sent to temporary streams so they can be told apart from the result: {result, printed, messages}.
   The message stream never wraps, so each message stays on one line. *)
(* Print sends its text at once as a stdout part, each argument in one-line form (InputForm when OutputForm would take several lines), and each
   graphic among its arguments as an image part, in order. Input and InputString fail at once, since stdin carries the requests. *)
printPiece[s_String] := s;
printPiece[e_] := With[{text = ToString[e, OutputForm, PageWidth -> Infinity]}, If[StringContainsQ[text, "\n"], ToString[e, InputForm], text]];
visualQ[e_] := ! StringQ[e] && ! FreeQ[e, _Graphics | _Graphics3D | _Image | _Graph];
imagePart[e_] := Join[<|"kind" -> "image", "src" -> pngText[e]|>, plotEntry[e]];
labPrint[args___] := Module[{text = ""},
  Scan[If[visualQ[#],
      If[text =!= "", emitPart[<|"kind" -> "stream", "name" -> "stdout", "text" -> text <> "\n"|>]; text = ""];
      emitPart[imagePart[#]],
      text = text <> printPiece[#]] &, {args}];
  If[text =!= "" || {args} === {}, emitPart[<|"kind" -> "stream", "name" -> "stdout", "text" -> text <> "\n"|>]];
];
noInput = "Cells cannot read input: stdin is not connected. Set the value in the code, or make it a cell param.";

SetAttributes[captured, HoldFirst];
captured[expr_] := Module[{out, msg, result},
  out = OpenWrite[CharacterEncoding -> "UTF-8", FormatType -> OutputForm];
  msg = OpenWrite[CharacterEncoding -> "UTF-8", PageWidth -> Infinity];
  result = Internal`InheritedBlock[{Print, Input, InputString},
    Unprotect[Print, Input, InputString];
    Print[args___] := labPrint[args];
    Input::nostdin = noInput;
    InputString::nostdin = noInput;
    Input[___] := (Message[Input::nostdin]; $Failed);
    InputString[___] := (Message[InputString::nostdin]; $Failed);
    Block[{$Output = {out}, $Messages = {msg}, $MessagePrePrint = oneLine}, CheckAbort[expr, $Aborted]]];
  {result, readText[Close[out]], readText[Close[msg]]}
];

(* A value already in a textual form (TeXForm, InputForm, ...) is shown as that text, not typeset again. *)
formQ[expr_] := MatchQ[Head[expr], TeXForm | InputForm | FullForm | OutputForm | CForm | FortranForm | MathMLForm];

(* A list of graphics is drawn as one row of them (three per row beyond three), as a notebook shows it. *)
graphicsListQ[expr_] := ListQ[expr] && expr =!= {} && AllTrue[expr, graphicOf[#] =!= None &];
graphicsGrid[l_List] := If[Length[l] <= 3, GraphicsRow[sizedGraphic /@ l], GraphicsGrid[Partition[sizedGraphic /@ l, 3, 3, {1, 1}, {}]]];

(* TeXForm of a large value takes minutes (a 5000-element list, a 300 by 300 matrix), so past maxLatexLeaves leaves the value is text:
   its dimensions first, then its InputForm cut to maxText characters. *)
maxLatexLeaves = 2000;
maxText = 20000;
largeText[expr_] := Module[{dims = Dimensions[expr], head, text},
  head = Which[
    MatrixQ[expr], StringRiffle[ToString /@ Take[dims, 2], FromCharacterCode[215]] <> " matrix",
    ListQ[expr], ToString[Length[expr]] <> "-element list",
    True, ToString[Head[expr], InputForm] <> " expression"];
  (* A matrix is one row per line. Only the first elements are written out (each takes at least two characters), so a huge list costs no more than the cut. *)
  text = Which[
    MatrixQ[expr], StringRiffle[(ToString[#, InputForm] &) /@ Take[expr, UpTo[200]], "\n"],
    ListQ[expr] && Length[expr] > maxText / 2, StringDrop[ToString[Take[expr, maxText / 2], InputForm], -1] <> ", ...}",
    True, ToString[expr, InputForm]];
  head <> "\n" <> cutText[text, maxText]
];

(* The cell's syntax error, with the line (and column) the parser stopped at, in place of the parser's message. *)
syntaxError[code_String] := Module[{length = SyntaxLength[code], prefix, line, column},
  If[length >= StringLength[code],
    "Syntax error: incomplete expression on line " <> ToString[StringCount[StringTrim[code, Whitespace ~~ EndOfString], "\n"] + 1],
    prefix = StringTake[code, length];
    line = StringCount[prefix, "\n"] + 1;
    column = length - Max[0, Last[Flatten[{0, StringPosition[prefix, "\n"][[All, 1]]}]]] + 1;
    "Syntax error on line " <> ToString[line] <> ", column " <> ToString[column]
  ]
];

(* Evaluates the code in Global`. A Manipulate frame's PNG is rendered in a second capture whose output and messages count as the cell's,
   unless a preview answers the frame's spec alone. Messages beside a result become its warnings; the messages are the error only when
   there is no result: $Failed, $Aborted, or Null with no printed text. *)
evaluate[code_String, params_Association, preview_] := Module[{result, printed, messages, spec, png, morePrinted, moreMessages, warnings, answer},
  {result, printed, messages} = captured[toFrame[ToExpression[code], params]];
  If[MatchQ[result, frameResult[_Association, _]] && ! KeyExistsQ[result[[1]], "error"],
    spec = If[preview && StringTrim[messages] === "", specOf[result[[2]]], None];
    If[StringQ[spec],
      result = frameResult[Append[result[[1]], "plot" -> spec], None],
      {png, morePrinted, moreMessages} = captured[pngText[result[[2]]]];
      printed = printed <> morePrinted;
      messages = messages <> moreMessages;
      result = If[png === $Aborted, $Aborted, frameResult[Join[<|"image" -> png|>, result[[1]]], result[[2]]]]
    ]
  ];
  messages = StringTrim[messages];
  warnings = Select[StringTrim /@ StringSplit[messages, "\n"], # =!= "" &];
  answer = Which[
    result === $Failed || result === $Aborted, <|"error" -> If[messages =!= "", messages, ToString[result]]|>,
    result === Null && messages =!= "" && StringTrim[printed] === "", <|"error" -> messages|>,
    MatchQ[result, frameResult[_Association, None]], result[[1]],
    MatchQ[result, frameResult[_Association, _]], Join[result[[1]], plotOf[result[[2]]]],
    result === Null, <||>,
    StringQ[result], <|"text" -> result|>,
    formQ[result], <|"text" -> cutText[ToString[result], maxText]|>,
    graphicOf[result] =!= None, With[{json = specJson[result]},
      If[preview && StringQ[json], <|"plot" -> json|>, Join[<|"image" -> pngText[result]|>, If[StringQ[json], <|"plot" -> json|>, <||>]]]],
    graphicsListQ[result], <|"image" -> pngText[graphicsGrid[result]]|>,
    (* An image, a graph, and a layout holding graphics (Row, Column, Grid, a list with a plot) are drawn as one picture. *)
    MatchQ[result, _Image | _Graph] || visualQ[result], <|"image" -> pngText[result]|>,
    True, valueAnswer[result]
  ];
  (* Controls of a Manipulate that the note cannot draw are warnings. *)
  If[KeyExistsQ[answer, "notes"], warnings = Join[warnings, answer["notes"]]; answer = KeyDrop[answer, "notes"]];
  (* An error made of the messages does not repeat them as warnings. *)
  If[warnings =!= {} && Lookup[answer, "error", None] =!= messages, answer = Append[answer, "warnings" -> warnings]];
  {answer, printed}
];

(* A value that TeXForm cannot typeset is shown as text: TeX that comes out empty or holds box or private-character leftovers is not used. *)
badTeXQ[tex_] := ! StringQ[tex] || StringTrim[tex] === "" ||
  StringContainsQ[tex, "\\unicode{f" | "Convert`" | "BoxesToTeX" | "Box[" | "\\left[\\right]" | "\\text{SparseArray}" | "\\text{InterpolatingFunction}"];
shortText[e_] := cutText[ToString[Short[e, 5], OutputForm, PageWidth -> 160], maxText];

(* A Dataset of rows with the same keys is a table part; any other Dataset is the text of its data. *)
datasetAnswer[ds_] := Module[{rows = Quiet[Normal[ds]], keys, cell},
  If[ListQ[rows] && rows =!= {} && AllTrue[rows, AssociationQ] && SameQ @@ (Keys /@ rows),
    keys = Keys[First[rows]];
    cell[v_] := StringReplace[If[StringQ[v], v, ToString[v, InputForm]], {"|" -> "\\|", "\n" -> " "}];
    emitPart[<|"kind" -> "table", "text" -> StringRiffle[Join[
      {"| " <> StringRiffle[cell /@ keys, " | "] <> " |", "|" <> StringRiffle[ConstantArray["---", Length[keys]], "|"] <> "|"},
      ("| " <> StringRiffle[cell /@ Values[#], " | "] <> " |" &) /@ Take[rows, UpTo[50]]], "\n"]|>];
    If[Length[rows] > 50, <|"text" -> ToString[Length[rows] - 50] <> " more rows"|>, <||>],
    <|"text" -> cutText[ToString[rows, InputForm], maxText]|>]];

valueAnswer[result_] := Which[
  Head[result] === Dataset, datasetAnswer[result],
  Head[result] === Sound, <|"text" -> "A sound of " <> ToString[Quiet[Round[QuantityMagnitude[UnitConvert[Duration[result], "Seconds"]], 0.01]]] <> " s, which a note cannot play."|>,
  Head[result] === SparseArray, With[{dense = If[Times @@ Dimensions[result] <= maxLatexLeaves, Normal[result], None]},
    If[dense === None, <|"text" -> shortText[result]|>, valueAnswer[dense]]],
  Head[result] === Association, <|"text" -> cutText[ToString[result, InputForm], maxText]|>,
  LeafCount[result] > maxLatexLeaves, <|"text" -> largeText[result]|>,
  True, With[{tex = Quiet[ToString[TeXForm[result]]]}, If[badTeXQ[tex], <|"text" -> shortText[result]|>, <|"latex" -> tex|>]]
];

(* mathAnswer: the math request evaluators, which use captured and oneLine above. *)
Get[FileNameJoin[{DirectoryName[$InputFileName], "mathDriver.wl"}]];

(* The variables listing: at most maxVariables Global` symbols with an own value, sorted by name; values are read held, never re-evaluated. *)
maxVariables = 200;

cutText[text_String, limit_Integer] := If[StringLength[text] <= limit, text, StringTake[text, limit - 1] <> FromCharacterCode[8230]];

heldValue[name_String] := Replace[ToExpression["Global`" <> name, InputForm, Hold], {Hold[s_Symbol] :> With[{own = OwnValues[s]}, If[own === {}, None, Extract[own, {1, 2}, Hold]]], _ -> None}];

heldType[Hold[v_]] := ToString[Head[Unevaluated[v]], InputForm];

heldSummary[Hold[v_]] := Which[
  AtomQ[Unevaluated[v]], ToString[Unevaluated[v], InputForm],
  MatchQ[Unevaluated[v], _List], ToString[Dimensions[Unevaluated[v]], InputForm],
  True, ToString[Short[HoldForm[v]], OutputForm]
];

variableEntry[name_String, held_Hold] := <|
  "name" -> name,
  "type" -> cutText[Quiet[Check[heldType[held], "?"]], 40],
  "summary" -> cutText[Quiet[Check[heldSummary[held], "?"]], 80]
|>;

listVariables[] := Module[{named, width},
  named = Select[{#, Quiet[Check[heldValue[#], None]]} & /@ (Last[StringSplit[#, "`"]] & /@ Names["Global`*"]), MatchQ[#[[2]], _Hold] &];
  (* Codes padded to one length compare element by element, so the order is by code point as in the other drivers. *)
  width = Max[0, StringLength[First[#]] & /@ named];
  named = SortBy[named, PadRight[ToCharacterCode[First[#]], width, -1] &];
  <|"variables" -> (variableEntry @@@ Take[named, UpTo[maxVariables]]), "truncated" -> Length[named] > maxVariables|>
];

(* Written once after the startup, so output the kernel prints while it starts (a licence banner on stderr) is told apart from cell output. *)
announceReady[] := writeFrame[<|"ready" -> True|>];

(* A cancel or a timeout of the host creates the abort file; while a request runs, this task removes it and aborts the run. *)
dropAbortFile[] := If[StringQ[abortFile] && FileExistsQ[abortFile], Quiet[DeleteFile[abortFile]]];
watchAbort[] := If[StringQ[abortFile],
  SessionSubmit[ScheduledTask[If[IntegerQ[runId] && FileExistsQ[abortFile], dropAbortFile[]; Abort[]], 0.2]]];

main[] := Module[{line, request, id, code, params, preview, invalid, outcome, math},
  watchAbort[];
  announceReady[];
  While[True,
    (* PLATFORM: in a kernel run with -script, InputString reads one line of stdin as it arrives and gives EndOfFile at the end. *)
    line = InputString[""];
    If[! StringQ[line], Break[]];
    If[StringTrim[line] === "", Continue[]];
    (* RawJSON decodes UTF-8 itself, so it is given the bytes of the line as characters. *)
    request = Quiet[ImportString[FromCharacterCode[ToCharacterCode[line, "UTF-8"]], "RawJSON"]];
    If[! AssociationQ[request], Continue[]];
    id = Lookup[request, "id", None];
    math = Lookup[request, "math", None];
    If[IntegerQ[id] && AssociationQ[math],
      dropAbortFile[]; runId = id;
      outcome = CheckAbort[mathAnswer[math], {mathReply["failed", "", {"The math request was stopped."}], ""}];
      runId = None;
      emit[id, <|"math" -> outcome[[1]]|>, outcome[[2]]];
      Continue[]
    ];
    If[IntegerQ[id] && Lookup[request, "variables", False] === True,
      emit[id, listVariables[], ""];
      Continue[]
    ];
    code = Lookup[request, "code", None];
    If[! IntegerQ[id] || ! StringQ[code], Continue[]];
    params = Lookup[request, "params", <||>];
    If[! AssociationQ[params], params = <||>];
    (* A bad name fails the whole request before any param is set or the cell runs. *)
    invalid = SelectFirst[Keys[params], ! validName[#] &, None];
    If[invalid =!= None,
      emit[id, <|"error" -> "Invalid parameter name " <> ToString[invalid]|>, ""];
      Continue[]
    ];
    KeyValueMap[setParam, params];
    preview = Lookup[request, "preview", False] === True;
    (* No Check here: Check also sees the messages that evaluate redirects into the error text. *)
    dropAbortFile[]; runId = id;
    outcome = CheckAbort[If[SyntaxQ[code], evaluate[code, params, preview], {<|"error" -> syntaxError[code]|>, ""}], {<|"error" -> "$Aborted"|>, ""}];
    runId = None;
    emit[id, outcome[[1]], outcome[[2]]]
  ]
];

End[];

LabshelfDriver`main[];
