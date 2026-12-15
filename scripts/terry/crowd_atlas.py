"""Bake a tintable crowd atlas with a white swatch for solid accessories."""
from pathlib import Path
from PIL import Image, ImageOps

folder = Path(__file__).resolve().parents[2] / 'src/player/terry/textures'
atlas = Image.new('RGB', (1536, 800), 'white')
for i, part in enumerate(('head', 'torso')):
    original = Image.open(folder / f'atlas_{part}.webp').convert('RGB')
    image = ImageOps.grayscale(original)
    if i == 0:
        image = image.point(lambda p: min(255, p * 1.33 + 5))
    else:
        image = image.point(lambda p: min(255, p * 1.6 + 74))
    atlas.paste(image.resize((768, 768), Image.Resampling.LANCZOS), (768 * i, 0))
atlas.save(folder / 'crowd.webp', quality=92)
