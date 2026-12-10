SeatLock logo files. Every file is a single SVG with no fonts inside (the wordmark is outlined), so it renders the same everywhere via `<img>`.

- `seatlock-lockup.svg`: mark + wordmark in Cardano Blue #0033ad with the check in Cardano Red #ff5553, for white and light grounds (`surface`, `surface-raised`, `surface-sunken`).
- `seatlock-lockup-white.svg`: mark + wordmark in white #ffffff with the check in Cardano Red #ff5553, for `blue` fills, `night`, dark theme and photos.
- `seatlock-mark.svg`: the mark alone, Cardano Blue #0033ad with a Cardano Red #ff5553 check. Default mark: favicon, nav, badge NFT.
- `seatlock-mark-white.svg`: the mark in white #ffffff with a Cardano Red #ff5553 check, for `blue` fills and dark grounds.
- `seatlock-mark-blue-mono.svg`: one-colour mark in Cardano Blue #0033ad, check cut out. For one-colour printing.
- `seatlock-mark-ink.svg`: one-colour mark in `ink` #13151d, check cut out. For black-only printing.
- `seatlock-app-icon.svg`: Cardano Blue #0033ad square with radius 14/64, the mark in white with a Cardano Red #ff5553 check. GitHub org avatar, social profiles, app and wallet listings.

## Images

In `images/`, built from the logos and the same colours:

- `banner.png`: README header.
- `social-preview.png`: 1280 × 640 card shown when the repository link is shared. Upload it under the repository's Settings → General → Social preview.
- `seat-lifecycle-*.png` and `architecture-*.png`: diagrams, for light and dark themes.

To change one, edit `images/source.html` and run `sh brand/images/render.sh`.
