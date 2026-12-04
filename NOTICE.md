# Third-party code in FastMusike

FastMusike is a fork of [Musike](https://github.com/Ernani1234/musike) (MIT License, see `LICENSE`).

## SongRec (GPL-3.0-or-later)

The Android app's "Identify song" feature includes code ported from [SongRec](https://github.com/marin-m/SongRec),
an open-source Shazam client by Marin M. and contributors, licensed under the GNU General Public License v3.0
or later:

- `mobile/android/app/src/main/java/app/musike/android/shazam/ShazamSignature.java` — the audio fingerprint
  (from `songrec/src/core/fingerprinting/algorithm.rs` and `signature_format.rs`)
- `mobile/android/app/src/main/java/app/musike/android/shazam/ShazamClient.java` — the recognition request
  (from `communication.rs` and `http_task.rs`)
- `server/src/shazam.ts` — both of the above, ported to TypeScript for the Windows app

Those files are distributed under the GPL-3.0-or-later. Because the Android app (APK) and the Windows app
(installer) include them, each of them as a whole is distributed under the terms of the GPL-3.0-or-later; the MIT-licensed Musike code it is built from
remains available under the MIT License as well. The full GPL text: https://www.gnu.org/licenses/gpl-3.0.html

The recognition uses Shazam's servers through the same unofficial endpoint as SongRec. It is not an official
Shazam API and may stop working if Shazam changes it.
