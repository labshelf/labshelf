// Pins LabShelf's R: the micromamba release per platform with its SHA-256, and the r-base version micromamba installs from conda-forge.
// r-base stays on 4.5.x: conda-forge builds its r-* packages for the 4.5 series, so a newer R would leave most of them uninstallable.
// CONTRACT: documents/contracts/managed-tools.md#r

type MicromambaPlatform = "darwin-arm64" | "darwin-x64" | "linux-x64" | "linux-arm64" | "win32-x64";

export interface RPin {
  /** The micromamba release tag. */
  micromamba: string;
  /** The r-base version from conda-forge. */
  rBase: string;
  binaries: Record<MicromambaPlatform, { url: string; sha256: string }>;
}

const RELEASE = "2.10.0-0";
const binary = (asset: string, sha256: string): { url: string; sha256: string } => ({
  url: `https://github.com/mamba-org/micromamba-releases/releases/download/${RELEASE}/${asset}`,
  sha256,
});

export const R_PIN: RPin = {
  micromamba: RELEASE,
  rBase: "4.5.3",
  binaries: {
    "darwin-arm64": binary("micromamba-osx-arm64", "c547639f5caf742236641c362746abb4a3505774753ecd08fe341643670c4c01"),
    "darwin-x64": binary("micromamba-osx-64", "8421462a1ef1df9f7acd114f9e2a24c1332ce4f4e29f44465b4acb44e2755172"),
    "linux-x64": binary("micromamba-linux-64", "701f39c06f8e6a670a0e186c8479b9e5c0502a2f0cda6cef65d83bdd2875e8bd"),
    "linux-arm64": binary("micromamba-linux-aarch64", "3bb56786e21b9b24024f599fe9185b4a59dc3f9f59937a42311ee583adbbb23c"),
    "win32-x64": binary("micromamba-win-64", "f8b4284bd4eb1134122eaf93b3ea6c7be567e596de5829e1a6f478e34e41974a"),
  },
};
