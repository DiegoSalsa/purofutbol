#!/bin/sh
set -eu

output=$(realpath -m "${1:?Indica el directorio de salida para FFplay.}")
script=$(realpath "$0")
cache="${2:-$output/sources}"
mkdir -p "$output" "$cache"
cache=$(realpath "$cache")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

fetch() {
    url=$1
    hash=$2
    file="$cache/${url##*/}"
    if [ ! -f "$file" ]; then
        curl --fail --location --silent --show-error --proto '=https' --retry 2 \
            --output "$work/download" "$url"
        printf '%s  %s\n' "$hash" "$work/download" | sha256sum --check --status
        mv "$work/download" "$file"
    fi
    printf '%s  %s\n' "$hash" "$file" | sha256sum --check
}

ffmpeg=ffmpeg-9.1
sdl=SDL2-2.32.10
sdl_devel=SDL2-devel-2.32.10-mingw.tar.gz
sdl_url=https://github.com/libsdl-org/SDL/releases/download/release-2.32.10
fetch "https://ffmpeg.org/releases/$ffmpeg.tar.xz" \
    1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
fetch "$sdl_url/$sdl.tar.gz" \
    5f5993c530f084535c65a6879e9b26ad441169b3e25d789d83287040a9ca5165
fetch "$sdl_url/$sdl_devel" \
    83a5d74012311edc3c0d40ea6faecbe57ad692aa033fa5dc273cc937e3938ff2

tar -xf "$cache/$ffmpeg.tar.xz" -C "$work"
tar -xf "$cache/$sdl_devel" -C "$work"
sdl_root="$work/$sdl/x86_64-w64-mingw32"
export PKG_CONFIG_LIBDIR="$sdl_root/lib/pkgconfig"
export PKG_CONFIG_PATH=
cd "$work/$ffmpeg"
./configure --arch=x86_64 --target-os=mingw32 --cross-prefix=x86_64-w64-mingw32- \
    --cc=x86_64-w64-mingw32-gcc-win32 \
    --pkg-config='pkg-config --define-prefix' --disable-autodetect \
    --disable-doc --disable-debug --disable-ffmpeg --disable-ffprobe \
    --disable-avdevice --disable-encoders --disable-muxers \
    --enable-sdl2 --enable-schannel --enable-w32threads \
    --extra-ldflags=-static-libgcc
make -j "${JOBS:-$(getconf _NPROCESSORS_ONLN)}" ffplay.exe
x86_64-w64-mingw32-strip ffplay.exe

cp ffplay.exe "$sdl_root/bin/SDL2.dll" "$output/"
cp COPYING.LGPLv2.1 "$output/FFmpeg-LICENSE.txt"
cp "$work/$sdl/LICENSE.txt" "$output/SDL2-LICENSE.txt"
cp "$cache/$ffmpeg.tar.xz" "$cache/$sdl.tar.gz" "$work/"
cp "$script" "$work/build-ffplay.sh"
tar -cf "$output/PuroFutbol-FFplay-fuentes.tar" -C "$work" \
    "$ffmpeg.tar.xz" "$sdl.tar.gz" build-ffplay.sh
