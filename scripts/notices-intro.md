# Third-party notices

FilmFlora's own code is under the MIT licence (see `LICENSE`). It uses the works below, each under its own licence. This file is made by `npm run notices`; edit `scripts/notices-intro.md`, not the result.

## Programs shipped beside the app

FilmFlora starts these as separate programs. They are not linked into it.

| Program | Build | Licence | Source code |
| --- | --- | --- | --- |
| FFmpeg 6.1.1 | Windows "essentials" build from gyan.dev, through `ffmpeg-static` | GPL-3.0 | https://github.com/FFmpeg/FFmpeg/commit/e38092ef93 |
| FFprobe | Windows "essentials" build `2023-02-13-git-2296078397` from gyan.dev, through `@ffprobe-installer` | GPL-3.0 | https://github.com/FFmpeg/FFmpeg/commit/2296078397 |

On macOS and Linux the same two packages supply builds by other people; `node_modules/ffmpeg-static` and `node_modules/@ffprobe-installer` name them. The builds contain further libraries, among them x264, x265 and LAME; FFmpeg's own README in the app's `ffmpeg-static` folder lists them.

Anyone who passes on an installer also passes on these programs, and then has to offer their complete source code as the GPL asks. The text of the GPL is in `ffmpeg.exe.LICENSE` in the same folder.

H.264, H.265 and AAC are covered by patents in some countries. A software licence does not grant rights to those patents.

## Electron

Installers contain Electron (MIT) and Chromium. Their notices are `LICENSE.electron.txt` and `LICENSES.chromium.html` in the app's folder.

## Microsoft libraries in `onnxruntime-node`

On Windows, ONNX Runtime (MIT) comes with `DirectML.dll`, which is under the Microsoft DirectML licence terms that allow passing it on with an application, and `dxcompiler.dll` (DirectX Shader Compiler, University of Illinois/NCSA licence). Neither is open source in the same sense as the rest: DirectML is a binary only.

## AI models

Models are not part of this repository or the installer. The app downloads one when the user asks for it.

| Model | Origin | Licence stated by its publisher |
| --- | --- | --- |
| Whisper tiny, base, small | OpenAI, converted by whisper.cpp | MIT |
| MODNet | Xenova/modnet | Apache-2.0 |
| SlimSAM 77 uniform | Xenova/slimsam-77-uniform | Apache-2.0 |
| U²-Net (small) | BritishWerewolf/U-2-Netp | Apache-2.0 |

## RNNoise

The noise removal in `@jitsi/rnnoise-wasm` is RNNoise, under the BSD 3-Clause licence:

```text
Copyright (c) 2017, Mozilla
Copyright (c) 2007-2017, Jean-Marc Valin
Copyright (c) 2005-2017, Xiph.Org Foundation
Copyright (c) 2003-2004, Mark Borgerding

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

- Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.

- Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the
documentation and/or other materials provided with the distribution.

- Neither the name of the Xiph.Org Foundation nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
``AS IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE FOUNDATION
OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Artwork, sounds and footage

The logo, icons of effects, stickers, title styles, backgrounds, sound effects, music and templates are original: they are drawn or synthesized by code in this repository. No third-party pictures, footage or recordings are included. The interface icons are from Lucide.
