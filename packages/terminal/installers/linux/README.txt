LabShelf Helper

The helper runs on your computer for the LabShelf website and browser extension: it builds LaTeX
projects, runs calculations and reads the library folders you choose. It runs as a login item
and answers the website on this machine only.

Install for your user:

  1. Put labshelf-helper where you want to keep it, for example
     ~/.local/share/labshelf-helper/bin/ (create the folder first).
  2. Run: ./labshelf-helper --register

Or let the script do both steps: run ./install.sh from this folder. It copies the helper into
~/.local/share/labshelf-helper/bin/ and registers it. Add --with-python
to also install Python for calculations. If the Python install fails, the helper is still installed.

--register adds two things for your user:
  - a login item (~/.config/autostart/labshelf-helper.desktop) that starts the helper with --serve
    after you log in. --serve keeps one helper running per machine and waits for the website.
  - a labshelf:// link handler (~/.local/share/applications) that lets the website start the helper
    when it is not running. Registering the handler uses xdg-mime and update-desktop-database from
    the xdg-utils package; without it the login item still works.

To remove the registration, run: ./labshelf-helper --unregister

To see and manage what the website may use:

  ./labshelf-helper --pairings              lists paired browsers (id, label, site, created, last seen)
  ./labshelf-helper --revoke <id|all>       removes one pairing, or all of them
  ./labshelf-helper --folders               lists the library folders the website added (id, name, path)
  ./labshelf-helper --forget-folder <id>    forgets one folder; your files are not touched

To remove the helper entirely, run: ./labshelf-helper --uninstall

--uninstall removes the login item and the labshelf:// handler (and any native messaging manifests
an older version wrote), deletes the bin/ folder in the helper's data folder
(~/.local/share/labshelf-helper/bin/) and leaves your projects and the shared managed tools folder.
Add --remove-site-data to also forget every paired browser and every folder the website added.
Delete the binary yourself if you put it somewhere else.
