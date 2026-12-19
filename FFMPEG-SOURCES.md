# Source code of the bundled FFmpeg

The Windows installer contains `ffmpeg.exe` and `ffprobe.exe`, both under the GNU General Public License, version 3. This page says where to get the source code of both programs and of every library built into them, free of charge. FilmFlora ships them unchanged and starts them as separate programs.

If a link stops working, open an issue at https://github.com/aayushbhatt-18/FilmFlora/issues and the source will be provided another way.

## The programs

Both come from one build, "6.1.1 essentials" by gyan.dev: https://github.com/GyanD/codexffmpeg/releases/tag/6.1.1

| File | SHA-256 |
| --- | --- |
| `ffmpeg.exe` | `04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00` |
| `ffprobe.exe` | `3a7e2dc003dc2cd1472827e4c7c4f056ae1ae0ae7c5bbc580c99b49827351ba4` |

Source of FFmpeg 6.1.1: https://github.com/FFmpeg/FFmpeg/archive/e38092ef9395d7049f871ef4d5411eb410e283e0.tar.gz

`ffmpeg -version` prints the options it was configured with.

## Build scripts and patches

The build is made with media-autobuild_suite, which downloads, patches and compiles everything. Its maker does not publish which revision was used, so these are the ones current at the time of the build (end of December 2023):

| What | Source |
| --- | --- |
| Build scripts | https://github.com/m-ab-s/media-autobuild_suite/archive/56bc538a941134f68a436dd79e8301db5d18c516.tar.gz |
| Patches, among them those for x265 and zimg | https://github.com/m-ab-s/mabs-patches/archive/03f730a83ab40c568b5080e68d184379db59d111.tar.gz |
| Patch for Xvid | https://github.com/m-ab-s/xvid/compare/lighde.patch |
| Patch for vid.stab | https://github.com/georgmartius/vid.stab/pull/108.patch |
| Recipes and patches of the MSYS2 packages below | https://github.com/msys2/MINGW-packages/tree/741c289eb1fd587b4b0d42d7c8be1c00ecc6dd0c |

## Libraries compiled by the build scripts

| Library | Version | Licence | Source |
| --- | --- | --- | --- |
| AMF | 1.4.32 | MIT | https://github.com/GPUOpen-LibrariesAndSDKs/AMF/archive/c48e50ad6c8723c006b2c145d8fa49ecc0651022.tar.gz |
| aom | 3.8.0-180-g0eeb62d344 | BSD-2-Clause | https://aomedia.googlesource.com/aom/+archive/0eeb62d344b2ffabfc238813b43c677755a63c29.tar.gz |
| AviSynth+ (headers) | 3.7.3-38-geb3c4330 | GPL-2.0-or-later with exception | https://github.com/AviSynth/AviSynthPlus/archive/eb3c433031b180e97632ff32c199ccf980416bfc.tar.gz |
| fontconfig | 2.15.0 | MIT | https://www.freedesktop.org/software/fontconfig/release/fontconfig-2.15.0.tar.xz |
| FreeType | 2.13.2 | FTL or GPL-2.0 | https://github.com/freetype/freetype/archive/920c5502cc3ddda88f6c7d85ee834ac611bb11cc.tar.gz |
| FriBidi | 1.0.13-2-g5b9a242 | LGPL-2.1-or-later | https://github.com/fribidi/fribidi/archive/5b9a242cbbb0cf27d20da9941667abfc63808c19.tar.gz |
| Game_Music_Emu | 0.6.3 | LGPL-2.1-or-later | https://github.com/libgme/game-music-emu/archive/e76bdc0cb916e79aa540290e6edd0c445879d3ba.tar.gz |
| GnuTLS | 3.6.16 | LGPL-2.1-or-later | https://www.gnupg.org/ftp/gcrypt/gnutls/v3.6/gnutls-3.6.16.tar.xz |
| HarfBuzz | 8.3.0-41-gd455066ad | MIT | https://github.com/harfbuzz/harfbuzz/archive/d455066ad24ff39e74b7a7cb8001ea8bd20caacc.tar.gz |
| libass | 0.17.0-63-gc047dd2 | ISC | https://github.com/libass/libass/archive/c047dd2ea16f73abb4f448e6db3637158c1226d0.tar.gz |
| libogg | 1.3.5 and later fixes | BSD-3-Clause | https://github.com/xiph/ogg/archive/db5c7a49ce7ebda47b15b78471e78fb7f2483e22.tar.gz |
| libopenmpt | 0.6.12-54-g7ec8c1440 | BSD-3-Clause | https://github.com/OpenMPT/openmpt/archive/7ec8c1440ddac9c407da5defaeb48fd9ac6a4761.tar.gz |
| libvpx | 1.13.1-601-g655da33b8 | BSD-3-Clause | https://github.com/webmproject/libvpx/archive/655da33b89770dff923b409267a566ab08330922.tar.gz |
| libwebp | 1.3.2-109-ge78e924f | BSD-3-Clause | https://github.com/webmproject/libwebp/archive/e78e924f84ddcd41fc5d55583bc32f4ddc4100a3.tar.gz |
| libxml2 | 2.13.0 in development | MIT | https://github.com/GNOME/libxml2/archive/e45a4d711500298dfc7ee8f630acc18c71f14795.tar.gz |
| nv-codec-headers | 12.1.14.0-1-g75f032b | MIT | https://github.com/FFmpeg/nv-codec-headers/archive/75f032b24263c2b684b9921755cafc1c08e41b9d.tar.gz |
| oneVPL | 2.9 | MIT | https://github.com/intel/libvpl/archive/refs/tags/v2023.3.1.tar.gz |
| Opus | 1.4-9-gc8549975 | BSD-3-Clause | https://github.com/xiph/opus/archive/c85499757c148fede8604cffa12454206b6138ba.tar.gz |
| Rubber Band | 1.8.1 | GPL-2.0-or-later | https://github.com/m-ab-s/rubberband/archive/6c80b8d44f0ca7b85d91ae05ea48871de1fd1b2d.tar.gz |
| SDL | 2.28.0-345-g0f8f4f676 | Zlib | https://github.com/libsdl-org/SDL/archive/0f8f4f6764aaef941c27a344f0f1a53d9c4fb60f.tar.gz |
| Speex | 1.2.1-20-g3693431 | BSD-3-Clause | https://github.com/xiph/speex/archive/3693431241915ae71ff6f7f84ec56eca2198b037.tar.gz |
| SRT | 1.5.3-21-g02acd18 | MPL-2.0 | https://github.com/Haivision/srt/archive/02acd186d9c25d1efa064dc8bdc40ba76d410164.tar.gz |
| vid.stab | 1.1.1-4-g05829db | GPL-2.0-or-later | https://github.com/georgmartius/vid.stab/archive/05829db776069b7478dd2d90b6e0081668a41abc.tar.gz |
| VMAF | 3.0.0-28-gcf67786b | BSD-2-Clause-Patent | https://github.com/Netflix/vmaf/archive/cf67786bd63070bd06e76cc73caa4baca128ce1f.tar.gz |
| Vorbis | 1.3.7-10-g84c02369 | BSD-3-Clause | https://github.com/xiph/vorbis/archive/84c023699cdf023a32fa4ded32019f194afcdad0.tar.gz |
| x264 | 0.164.3172 | GPL-2.0-or-later | https://github.com/mirror/x264/archive/c1c9931dc87289b8aeba78150467f17bdb97d019.tar.gz |
| x265 | 3.5-153-gce8642f22 | GPL-2.0-or-later | https://bitbucket.org/multicoreware/x265_git/get/ce8642f22123f0b8cf105c88fc1e8af9888bd345.tar.gz |
| Xvid | 1.4.0-dev (after 1.3.7) | GPL-2.0-or-later | https://github.com/m-ab-s/xvid/archive/50e944f24eeee39ae69069a4322208275581c215.tar.gz |
| zimg | 3.0.5-150-g7143181 | WTFPL | https://github.com/sekrit-twc/zimg/archive/71431815950664f1e11b9ee4e5d4ba23d6d997f1.tar.gz |

## Libraries taken from MSYS2

| Library | Version | Licence | Source |
| --- | --- | --- | --- |
| bzip2 | 1.0.8 | bzip2 | https://sourceware.org/pub/bzip2/bzip2-1.0.8.tar.gz |
| Expat | 2.5.0 | MIT | https://github.com/libexpat/libexpat/releases/download/R_2_5_0/expat-2.5.0.tar.xz |
| GCC runtime libraries | 12.2.0 | GPL-3.0-or-later with runtime exception | https://ftp.gnu.org/gnu/gcc/gcc-12.2.0/gcc-12.2.0.tar.xz |
| GMP | 6.2.1 | LGPL-3.0-or-later or GPL-2.0-or-later | https://ftp.gnu.org/gnu/gmp/gmp-6.2.1.tar.xz |
| GSM | 1.0.22 | TU Berlin, permissive | https://repo.msys2.org/mingw/sources/mingw-w64-gsm-1.0.22-1.src.tar.zst |
| LAME | 3.100 | LGPL-2.0-or-later | https://downloads.sourceforge.net/project/lame/lame/3.100/lame-3.100.tar.gz |
| libiconv | 1.17 | LGPL-2.1-or-later | https://ftp.gnu.org/gnu/libiconv/libiconv-1.17.tar.gz |
| libsodium | 1.0.18 | ISC | https://github.com/jedisct1/libsodium/releases/download/1.0.18-RELEASE/libsodium-1.0.18.tar.gz |
| libssh | 0.10.4 | LGPL-2.1-or-later | https://www.libssh.org/files/0.10/libssh-0.10.4.tar.xz |
| libtasn1 | 4.19.0 | LGPL-2.1-or-later | https://ftp.gnu.org/gnu/libtasn1/libtasn1-4.19.0.tar.gz |
| mingw-w64 runtime | 10.0.0.r202.g4359b3570 | ZPL-2.1 and MIT | https://github.com/mingw-w64/mingw-w64/archive/4359b3570a717d20dcb4251f5b5e94459e1a64ac.tar.gz |
| Nettle | 3.8.1 | LGPL-3.0-or-later or GPL-2.0-or-later | https://ftp.gnu.org/gnu/nettle/nettle-3.8.1.tar.gz |
| OpenCORE AMR | 0.1.6 | Apache-2.0 | https://downloads.sourceforge.net/project/opencore-amr/opencore-amr/opencore-amr-0.1.6.tar.gz |
| OpenJPEG | 2.5.0 | BSD-2-Clause | https://github.com/uclouvain/openjpeg/archive/refs/tags/v2.5.0.tar.gz |
| OpenSSL | 3.0.7 | Apache-2.0 | https://github.com/openssl/openssl/releases/download/openssl-3.0.7/openssl-3.0.7.tar.gz |
| Theora | 1.1.1 | BSD-3-Clause | https://downloads.xiph.org/releases/theora/libtheora-1.1.1.tar.bz2 |
| vo-amrwbenc | 0.1.3 | Apache-2.0 | https://downloads.sourceforge.net/project/opencore-amr/vo-amrwbenc/vo-amrwbenc-0.1.3.tar.gz |
| XZ Utils (liblzma) | 5.2.9 | Public domain | https://tukaani.org/xz/xz-5.2.9.tar.xz |
| ZeroMQ | 4.3.4 | LGPL-3.0-or-later with exception | https://github.com/zeromq/libzmq/releases/download/v4.3.4/zeromq-4.3.4.tar.gz |
| zlib | 1.2.13 | Zlib | https://zlib.net/fossils/zlib-1.2.13.tar.gz |

MediaFoundation, Direct3D and DXVA are parts of Windows and are not included.

## How the versions were found

Most come from the list in the README that gyan.dev publishes with the build. The others, and as many of the listed ones as possible, were read from the programs themselves.

- **ZeroMQ:** the README says 4.3.5, but the programs contain 4.3.4. The table has what the programs contain.
- **x265:** the programs report `3.5+113-8787af124`. That is commit `ce8642f22`, 112 steps after 3.5, with the build scripts' one patch on top.
- **Xvid:** the README says 1.3.7, and the programs report 1.4.0-dev, the development version that follows it.
- **libxml2:** the programs only say 2.13.0, which was still in development. The exact commit is not recorded. The link is the last one before the build.
- **fontconfig, libogg, Rubber Band and Xvid:** the commit follows from the build scripts and the date.
- **libiconv and the mingw-w64 runtime:** the versions follow from the MSYS2 recipes, whose other versions all match the programs.

`npm run sources` checks that every link still works.

## macOS and Linux

There are no published installers for these systems. Whoever builds one ships other builds of FFmpeg and has to offer their source. The README files of https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1 name the makers and the library versions.
