// Sends links to the manual's old sections on the homepage (index.html#s9, #helper-macos…) to the same topic in manual.html.
// The old terminal section (s7) goes to the top while the terminal app is unreleased.
// The released apps link to labshelf.org/#s9 ("How sharing works") and labshelf.org/#helper-macos, so these keys must stay.

const MOVED = {
  "man-head": "", man: "",
  s1: "s1", "s1-1": "s1-1", "s1-2": "s1-2",
  s2: "s2", "s2-1": "s2-1", "s2-2": "s2-2", "s2-3": "s2-3", "s2-4": "s2-1", "s2-5": "s2-5",
  s3: "s2-6", "s3-1": "s2-6", "s3-2": "s2-6", "s3-3": "s2-8", "s3-4": "s2-9",
  s4: "s3", "s4-1": "s3-3", "s4-2": "s3-5", "s4-3": "s3-6", "s4-4": "s3-4", "s4-5": "s3-10",
  s5: "s5", "s5-1": "s5-1", "s5-2": "s5-3", "s5-3": "s5-4", "s5-4": "s5-4", "s5-5": "s5-11",
  "s5-6": "s3-1", "s5-7": "s5-3", "s5-8": "s5-11", "s5-9": "s5-12",
  "helper-macos": "helper-macos", "helper-unsigned": "helper-unsigned", "helper-uninstall": "helper-uninstall",
  s6: "s9", s7: "", "s7-1": "", "s7-2": "", "s7-3": "", "s7-4": "",
  s8: "s12-1", s9: "s8-6", s10: "s13",
};

function redirect() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!Object.hasOwn(MOVED, id)) return;
  location.replace(`manual.html${MOVED[id] ? `#${MOVED[id]}` : ""}`);
}

redirect();
addEventListener("hashchange", redirect);
