"""Normalize a reviewed GameVault shop draft into the shared Vite public assets."""

import argparse
import json
import math
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageOps


FPS = 24
SIZE = (1280, 720)
FRAMES = FPS * 5


def motion_frames(hero):
    width, height = SIZE
    y, x = np.mgrid[0:height, 0:width].astype(np.float32)
    x /= width
    y /= height
    for index in range(FRAMES):
        cycle = math.tau * index / FRAMES
        phase = cycle - math.sin(cycle)
        zoom = 1.015 + 0.025 * (1 - math.cos(phase)) / 2
        scale = 1 / zoom
        left = width * (1 - scale) * (0.5 + 0.27 * math.sin(phase))
        top = height * (1 - scale) * (0.5 + 0.23 * math.sin(phase))
        camera = hero.transform(SIZE, Image.Transform.AFFINE, (scale, 0, left, 0, scale, top), Image.Resampling.BICUBIC)
        base = np.asarray(camera, dtype=np.float32)
        light = np.exp(-((x - 0.55) / 0.32) ** 2 - ((y - 0.58) / 0.30) ** 2)
        fog = np.exp(-((y - .72 - .05 * np.sin(8 * x + phase)) / .137) ** 2)
        fog *= (1 + np.sin(9 * x - phase)) / 2.0
        base += light[..., None] * (2 + 2 * math.cos(phase))
        base += fog[..., None] * [10, 13, 15]
        yield np.clip(base, 0, 255).astype(np.uint8).tobytes()


def encode_imported_video(temporary, video, start, speed, logo):
    filters = [f'setpts=(PTS-STARTPTS)/{speed}', 'fps=24',
               'scale=1280:720:force_original_aspect_ratio=increase', 'crop=1280:720']
    if logo:
        x, y, width, height = logo
        filters.insert(0, f'delogo=x={x}:y={y}:w={width}:h={height}')
    encode = video_output(temporary)
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-ss', str(start),
                    '-i', str(video), '-map', '0:v:0', '-vf', ','.join(filters), *encode], check=True)
    frame = subprocess.check_output([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error',
                                    '-i', str(temporary / 'wallpaper.webm'), '-frames:v', '1',
                                    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'])
    Image.frombytes('RGB', SIZE, frame).save(temporary / 'wallpaper.webp', quality=88)


def video_output(temporary):
    return ['-an', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-crf', '27', '-b:v', '0',
            '-deadline', 'good', '-cpu-used', '4', str(temporary / 'wallpaper.webm')]


def encode_still_animation(temporary, wall):
    frames = motion_frames(wall)
    first_frame = next(frames)
    Image.frombytes('RGB', SIZE, first_frame).save(temporary / 'wallpaper.webp', quality=88)
    command = [imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
               '-s', '1280x720', '-r', str(FPS), '-i', 'pipe:0', *video_output(temporary)]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        try:
            encoder.stdin.write(first_frame)
            for frame_bytes in frames:
                encoder.stdin.write(frame_bytes)
        finally:
            encoder.stdin.close()
        if encoder.wait() != 0:
            raise RuntimeError('FFmpeg could not encode the wallpaper.')


def prepare(args):
    draft = json.loads(args.manifest.read_text(encoding='utf-8'))
    set_id = draft['id']
    if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', set_id) or len(set_id) > 48:
        raise ValueError('Invalid shop set ID.')
    if not math.isfinite(args.start) or args.start < 0 or not 0 < args.speed <= 1:
        raise ValueError('--start must be nonnegative and --speed must be greater than 0 and at most 1.')
    if (args.start or args.speed != 1 or args.delogo) and not args.video:
        raise ValueError('--start, --speed, and --delogo require --video.')
    if args.delogo and (min(args.delogo[:2]) < 1 or min(args.delogo[2:]) < 3):
        raise ValueError('--delogo requires positive source coordinates and a rectangle at least 3x3.')

    hero = Image.open(args.hero).convert('RGB')
    avatar = ImageOps.fit(Image.open(args.avatar).convert('RGB'), (384, 384), Image.Resampling.LANCZOS)
    frame = Image.open(args.frame).convert('RGBA')
    frame = ImageOps.contain(frame, (384, 384), Image.Resampling.LANCZOS)
    if frame.width != frame.height or any(frame.getpixel(point)[3] > 15 for point in [
        (0, 0), (frame.width - 1, 0), (frame.width // 2, frame.height // 2),
    ]):
        raise ValueError('The frame needs a square canvas and real transparency outside and at the center.')
    if frame.getchannel('A').getextrema()[1] < 224:
        raise ValueError('The frame must contain visible artwork.')

    wall = ImageOps.fit(hero, SIZE, Image.Resampling.LANCZOS, centering=(.5, .42))
    banner = ImageOps.fit(hero, (1440, 450), Image.Resampling.LANCZOS, centering=(.5, .42))
    target = args.output / set_id
    args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=f'.{set_id}-', dir=args.output) as directory:
        temporary = Path(directory)
        avatar.save(temporary / 'avatar.webp', quality=88)
        frame.save(temporary / 'frame.png', optimize=True)
        banner.save(temporary / 'banner.webp', quality=87)
        if args.video:
            encode_imported_video(temporary, args.video, args.start, args.speed, args.delogo)
        else:
            encode_still_animation(temporary, wall)
        target.mkdir(exist_ok=True)
        for path in temporary.iterdir():
            path.replace(target / path.name)
    print(target.resolve())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', required=True, type=Path)
    parser.add_argument('--hero', required=True, type=Path)
    parser.add_argument('--avatar', required=True, type=Path)
    parser.add_argument('--frame', required=True, type=Path)
    parser.add_argument('--video', type=Path)
    parser.add_argument('--start', type=float, default=0, help='Source timestamp in seconds for the start of the loop.')
    parser.add_argument('--speed', type=float, default=1, help='Forward playback speed, greater than 0 and at most 1.')
    parser.add_argument('--delogo', type=int, nargs=4, metavar=('X', 'Y', 'W', 'H'), help='Fixed visible logo rectangle in source pixels.')
    parser.add_argument('--output', type=Path, default=Path('public/shop/sets'))
    prepare(parser.parse_args())
