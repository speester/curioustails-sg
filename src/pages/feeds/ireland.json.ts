// GET /feeds/ireland.json — the public Ireland feed the breed .sg sites read.
// Whitelisted by scripts/imports/lib/public-ireland.mjs; photo URLs are absolute,
// resized 720w WebP from the build. Prerendered: the file is rebuilt on every deploy.
import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import feed from '../../data/imported-puppies.json';
import { toPublicIreland } from '../../../scripts/imports/lib/public-ireland.mjs';

export const prerender = true;

const ORIGIN = 'https://curioustails.sg';

const photos = import.meta.glob<ImageMetadata>('../../assets/imported/*.webp', {
  eager: true,
  import: 'default',
});

export const GET: APIRoute = async () => {
  const resolved = new Map<string, { url: string; width: number; height: number }>();
  for (const [path, src] of Object.entries(photos)) {
    const file = path.split('/').pop()!;
    const img = await getImage({ src, width: 720, format: 'webp' });
    resolved.set(file, {
      url: ORIGIN + img.src,
      width: Number(img.attributes.width ?? 720),
      height: Number(img.attributes.height ?? Math.round((720 * src.height) / src.width)),
    });
  }
  const out = toPublicIreland(feed as never, (file: string, alt: string) => {
    const r = resolved.get(file);
    return r ? { ...r, alt } : null;
  });
  return new Response(JSON.stringify(out, null, 2) + '\n', {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
