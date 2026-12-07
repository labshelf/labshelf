SPIKE: the throwaway bundle was LabShelfSpikeHelper.app/Contents/{Info.plist,MacOS/launch}; Info.plist is kept here.
MacOS/launch was a sh script that appended its argv to evidence/macos-url-launch.log and exec'd node ../helper.mjs.
Registered with: lsregister -f LabShelfSpikeHelper.app ; removed with: lsregister -u LabShelfSpikeHelper.app (then deleted,
so Launch Services cannot rediscover it). See research/spike-helper.md (d).
