# GameVault shop sets

Import `gamevault-shop-set.json` into n8n or use the existing draft named **GameVault - Draft game shop set**. Attach a Basic Auth credential to **Choose game and assets** before testing the form. Use the Test URL from the editor. The workflow accepts the Rebirth preset, a Steam store link, or an App ID. It reads the game title and downloads the Steam library hero.

## Render and review

- **Bản nháp / nhập file** needs only the form credential. Run it with no uploads to get the hero and prompts for rendering in ChatGPT or Gemini on the web. Submit again with the avatar, transparent frame, and optional clip.
- For AI rendering, configure Generic Credential Type → Header Auth on **Render avatar** and **Render frame** with an OpenAI API credential. Set the header name to `Authorization` and the value to `Bearer <API key>`. Set a separate Runway credential on **Submit Runway clip** and **Read Runway task**. The provided nodes send the Runway version header separately.
- Choose **AI: chỉ tạo các món còn thiếu** to render only missing uploads. To replace a single item, choose that item’s render mode and upload any prior results to keep. A failed replacement keeps the uploaded original and records the failure in `render-brief.json`.
- In the finished execution, download `data` from **Downloadable draft ZIP**. Unzip it, open `review.html`, and inspect the artwork and render report. The review is local and works with the files next to it.

## Prepare approved assets

From the repo root, install Pillow, NumPy, and imageio-ffmpeg into your Python environment. Use the actual draft filenames from the ZIP. The following example includes a Runway clip. Omit `--video` to create a continuous five-second loop from `hero.jpg` with slow camera motion, haze, and light.

```powershell
python scripts/prepare-shop-set.py --manifest path/to/draft.json --hero path/to/hero.jpg --avatar path/to/avatar.png --frame path/to/frame.png --video path/to/video.mp4
```

Imported clips play forward to the end and keep their original duration by default. For a video from Gemini on the web, the command accepts optional `--start` in seconds and `--speed`. Use `--delogo X Y W H` in the original video's pixels if you need to remove a fixed visible logo. Review the result at full size, especially textured areas. Both pilot themes use the full ten-second prepared clips.

The command writes a static avatar, transparent frame, profile banner, wallpaper poster, and silent 1280×720 WebM to `public/shop/sets/<id>/`. Test the result and add its reviewed `draft.json` object to `src/shared/shop-game-sets.json` to include it in the next normal GameVault build. Keep the existing set ID when replacing artwork so purchases and equipment continue to resolve. The workflow and packager leave the shared shop manifest under source control and require the normal review and release process.
