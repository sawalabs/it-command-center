# Herdr Retro Pixel Assets

Assets extracted directly from the supplied IT Command Center reference image.
No characters were redrawn or generated.

## Contents
- avatars/: five transparent PNG portraits (Tech Leader, Programmer, QA Reviewer, DevOps, and Headset Engineer).
- mascots/: transparent PNG CRT computer and programmer with laptop.
- avatars-2x/ and mascots-2x/: integer 2x nearest-neighbor scaled versions.
- original-crops/: unchanged RGB crops from the supplied screenshot.
- preview.png: contact sheet on a dark background.

The headset character is labeled CI/CD Engineer in the reference but can be assigned to any role.
The PNG alpha masks are estimated from image brightness; ink is normalized to warm cream (#C9C9BA). Original crops are retained for fidelity.
The source is a compressed screenshot, not the original illustration layers; fine edge detail is limited by its resolution. The 2x files do not add original detail.

Suggested rendering: keep aspect ratio; use roughly 24–32 logical pixels for avatar height and 75–125 for mascot width, adjusting to the actual UI and display scaling. Use nearest-neighbor scaling if supported.
