// The sample inputs of the AI settings' Test buttons: an equation image to read, and the check that an answer to it is plausible LaTeX.

/** A 260×80 grey PNG of `E = mc^2` in Times, black on white, like a reader crop. */
export const SAMPLE_EQUATION_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAQQAAABQCAAAAADaC1SDAAAE8ElEQVR42u2ba2yURRSGn20XFnqjQgsGhBpAbKqtAQ2GtNVeKSAGw0WEEAwlBBGJTfECGg0EYoyaiIhSg6DG4A/AIAFpLUhQ0BALAXGR0FhMKTRC7dVsaaHb1x+73bZQSrKlu592zq/zzUzmzT57Zuac+XZtwliIQWAgGAgGgoFgIBgIBoKB8F+F4Jx3d/+4peW9LWOzctq8d04zQPS+5L4bCZcXzCxxledT91RN7wqFrrEuhA3jPx7eb1CO7XBjTHKfjYQ/1gKwKoYTfXc5fN4PAMdE+psjcgAJBkKZ7ek+D+HS6bmj+zyEDyLe6WUFu+UZnN9UMLIvZ4wA7qyEj4JYOxy1dWGzAw3h9aiNwSygUq6fmwZQLsndXHNuZzrwZIAZbD2zM7T3VdSd/QaMbn98i5ArCqjtmdYUAJWQ28ZJRvvj6sRJsQGNg/0bdjkA2BfEI/IskN7h+cHArob9r349EGg+k+sM4hH50w0Q6gIKYceC64O9X1Xv3qt0f0QmOok/G6zD8VB2a5ubdSB4kXDR2WlLCLBluAOl1O2eUHTDavi/2u0g2NI8blVqH4XQchASY7wXHGl+S/zz6+73ns+5bxvwd35c9PIWAIozwhNPd0pYDi5JiHTEPVsaBArd5BA/Anket3boDzd0lnQ9XejN02ROGA5QJp0YAbBJklYCJHcY9W2CfeGBmqbj8VFOBdq6g/AasEeSdH1GxDW/IUhXE2CM9EsUAE9IWu4Z3NI2on4eDzklyZ3GIktBmAChdZLr3NYkpvdIZS4s05+xCd/XjoZsaZ0t79JqoMbbfyGeyY2SpFyYbSUIl20dvuGNPVK5B3Y3PTypXkqFF1QculHaCXa3p7tyFOM9DGqAT6wE4Qtgi9TaWLoCzvZExAn2+pfHVUvuaNhVFbtO0hqY4OlueoQBpR63dVZErttKEOZ5y2hJqSN7JPIuJJ8cdEbSCbDXzp8pSSmQ7+leBW8qmHZrCO4hEO/183J7JJIJa1M+laT1kFoY1yCpwQ7FkqRSO4Nqgwrh1nlCSTXkeP2GyTd1H7d1aV2l4Y1HoSFisTf9ys7bEgkcbCHsMQDWtzA/2qLJUhHQ9tlPZfaoEmom4tAWgPpjUD4x2zt9ugOgfgfMCXLKeMsYeRQcrjsSbcvBtl6StAvCR12UJI2CDyVJ2yHUJWsuh5oSSA67I5yLIObFNs+1cATA7xdgCgA/w/Awi9YOxa3tW0LPrKwMXooA4DuIzAegEMaO9XRDlFULqCLuFIRCsC8CwFkBS+5qm36K97YKqtsHV75iIQitRTAsqVNTXVKVv6shK9ZXmi/zHBhHfBDC4a9TvtdNmakW2hiPAM90anGlP+fXrtMUDtt8+UKGxysEh0un3pC0Aki+6r1hj/nMSsnSUuD9jg2VKSGlfikcAHu1B6PDh2MVpKki8aSkwwBJO640n//y8ZDNVsoYK8KAr9qfrxXEMss/hZWQ7fH2gqPe46bDjMPjDkmSpvuicuA31kmb3VV7xwHkVLZKblflsW2LhwDH/FN4ADb78oWp3sZ7gVjvhHVt15jxJRaqHe7vcvNI9U+gAmyVHncMFHhb344ctsz3Rq9l+9Sh/QZnbW0OVrJkM/+BMr9tNhAMBAPBQDAQDAQDwUAwEAwEA8FAMBAMBAPBQDAQDAQDwUAwEAwEA8FAMBAMhF6wfwGewzV1lW0QnAAAAABJRU5ErkJggg==";

/** What the sample shows. */
export const SAMPLE_EQUATION_LATEX = "E = mc^2";

/**
 * Whether a reply to the sample reads as its equation: after dropping spaces, braces and delimiters it holds `E=mc` followed by a 2
 * (`mc^2`, `mc^{2}`, `m c^2`).
 */
export function isPlausibleSampleLatex(reply: string): boolean {
  const flat = reply.replace(/\\[()[\]]|\$|\\[,;! ]|\s|[{}]/g, "").replace(/\\(?:mathrm|mathit|text)/g, "");
  return /E=mc\^?2/.test(flat);
}
