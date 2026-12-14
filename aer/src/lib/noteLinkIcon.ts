import { noteIconPresets } from "./noteIconPresets";

function iconKind(id: string | null | undefined) {
  if (!id) return null;
  if (Object.hasOwn(noteIconPresets, id)) return "preset";
  if (/^https?:\/\/|^data:image\//i.test(id)) return "image";
  if (id.startsWith("custom:") || /\p{Extended_Pictographic}/u.test(id)) return "glyph";
  return null;
}

export function noteLinkIcon(id: string | null | undefined, fallback: string) {
  const icon = id && iconKind(id) ? id : iconKind(fallback) ? fallback : "apps";
  const kind = iconKind(icon);
  if (kind === "image") return { image: icon };
  if (kind === "glyph") return { glyph: icon.startsWith("custom:") ? icon.slice(7) : icon };
  return { mask: `url("data:image/svg+xml,${encodeURIComponent(noteIconPresets[icon])}")` };
}
