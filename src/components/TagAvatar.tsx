import { useState, type CSSProperties } from "react";
import { Avatar } from "@openai/apps-sdk-ui/components/Avatar";
import { Button } from "@openai/apps-sdk-ui/components/Button";
import { Input } from "@openai/apps-sdk-ui/components/Input";
import { NOTE_ICONS, NoteIcon, normalizeCustomIcon } from "@/lib/noteIcons";
import type {
  Tag,
  TagAvatarColor,
  TagAvatarShape,
  TagAvatarStyle,
  TagAvatarVariant,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type SdkColor = Exclude<TagAvatarColor, "default">;

export const SDK_AVATAR_COLORS: { id: SdkColor; label: string }[] = [
  { id: "primary", label: "Primary" },
  { id: "secondary", label: "Secondary" },
  { id: "info", label: "Blue" },
  { id: "discovery", label: "Purple" },
  { id: "success", label: "Green" },
  { id: "danger", label: "Red" },
];

export const BOLD_ACCENT_SWATCHES: { hex: string; label: string }[] = [
  { hex: "#0000FF", label: "Electric Blue" },
  { hex: "#2563EB", label: "Cobalt" },
  { hex: "#4F46E5", label: "Indigo" },
  { hex: "#7C3AED", label: "Violet" },
  { hex: "#DB2777", label: "Pink" },
  { hex: "#E11D48", label: "Rose" },
  { hex: "#EA580C", label: "Orange" },
  { hex: "#D97706", label: "Amber" },
  { hex: "#059669", label: "Emerald" },
  { hex: "#0891B2", label: "Cyan" },
];

/** Relative luminance of a #RRGGBB hex color (0 = black, 1 = white) for contrast text & borders. */
function hexLuminance(hex: string): number {
  const clean = hex.replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return 0.5;
  const rgb = [0, 2, 4].map((i) => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastInkFor(hex: string): string {
  return hexLuminance(hex) > 0.42 ? "#111111" : "#ffffff";
}

function isImageUrl(icon: string): boolean {
  return /^https?:\/\/|^data:image\//i.test(icon);
}

/**
 * Renders a Tag using OpenAI SDK UI's native `<Avatar />` component.
 * - Uncustomized tags keep the exact quiet monochrome outline default.
 * - SDK UI semantic colors (`primary`, `secondary`, `info`, `discovery`, `success`, `danger`)
 *   use native `color` + `variant` (`soft` / `solid`) props so they automatically adapt to light & dark mode.
 * - Custom hex colors set `--avatar-background-color` & contrast `--avatar-text-color`.
 * - Active selection always renders a contrast-safe offset ring (`ring-offset-[var(--noto-sidebar)]`)
 *   so selected tags remain unmistakable even on white or very bright fills.
 */
const SDK_COLOR_SET = new Set<string>(SDK_AVATAR_COLORS.map((c) => c.id));

export function TagAvatar({
  tag,
  size = 24,
  active = false,
  onClick,
  onContextMenu,
  className,
}: {
  tag: Tag;
  size?: number;
  active?: boolean;
  onClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  className?: string;
}) {
  const mode: TagAvatarStyle = tag.avatarStyle ?? "icon";
  const shape: TagAvatarShape = tag.avatarShape ?? "circle";
  const variant: TagAvatarVariant = tag.variant ?? "solid";
  const legacyHex = typeof tag.color === "string" && /^#[0-9a-f]{6}$/i.test(tag.color.trim()) ? tag.color.trim() : "";
  const customHex = tag.customColor?.trim() || legacyHex;
  const hasCustomHex = /^#[0-9a-f]{6}$/i.test(customHex);
  const sdkColor: SdkColor | null =
    !hasCustomHex && typeof tag.color === "string" && SDK_COLOR_SET.has(tag.color)
      ? (tag.color as SdkColor)
      : null;
  const isColored = hasCustomHex || sdkColor !== null;

  const shapeCls = shape === "rounded" ? "!rounded-[7px]" : undefined;
  const iconPx = Math.max(9, Math.round(size * 0.58));

  const TagGlyph = (props: { className?: string }) => (
    <NoteIcon
      id={tag.icon}
      style={{ width: iconPx, height: iconPx, fontSize: iconPx }}
      className={cn("shrink-0", props.className)}
    />
  );

  // Content props passed directly to OpenAI SDK UI <Avatar>
  const useImage = mode === "icon" && isImageUrl(tag.icon);
  const avatarContentProps =
    mode === "color"
      ? { name: " " }
      : mode === "initial"
        ? { name: tag.name.trim() || "?" }
        : useImage
          ? { imageUrl: tag.icon }
          : { Icon: TagGlyph };

  // Custom hex overrides via SDK UI's own CSS custom properties (preserving --avatar-size!)
  const customStyle: CSSProperties | undefined = hasCustomHex
    ? ({
        "--avatar-size": `${size}px`,
        "--avatar-background-color": customHex,
        "--avatar-text-color": contrastInkFor(customHex),
        backgroundColor: customHex,
        color: contrastInkFor(customHex),
      } as CSSProperties)
    : undefined;

  // Contrast-safe border:
  // - Default monochrome: keeps the exact clean outline look
  // - Colored / custom: subtle hairline edge + crisp offset ring when active
  const ringCls = isColored
    ? active
      ? "z-10 ring-[1.75px] ring-[var(--noto-text)] ring-offset-[1.5px] ring-offset-[var(--noto-sidebar)]"
      : "ring-1 ring-inset ring-black/10 dark:ring-white/15 hover:brightness-110"
    : active
      ? "!bg-[var(--noto-sidebar)] !border-[1.5px] !border-current !text-[var(--noto-text)] z-10"
      : "!bg-[var(--noto-sidebar)] !border !border-current !text-[var(--noto-text)]/55 hover:!text-[var(--noto-text)]/85";

  return (
    <Avatar
      size={size}
      color={sdkColor ?? "secondary"}
      variant={isColored ? (hasCustomHex ? "solid" : variant) : "soft"}
      {...avatarContentProps}
      onClick={onClick}
      className={cn(
        onClick && "cursor-pointer",
        shapeCls,
        ringCls,
        hasCustomHex && "!bg-[var(--avatar-background-color)] !text-[var(--avatar-text-color)]",
        className,
      )}
      {...(onContextMenu ? ({ onContextMenu } as Record<string, unknown>) : {})}
      {...(customStyle ? ({ style: customStyle } as Record<string, unknown>) : {})}
    />
  );
}

/**
 * Shared avatar customization panel used in both Settings → Organize and
 * the Sidebar tag dropdown menu.
 */
export function TagAvatarCustomizer({
  tag,
  onUpdate,
  onDone,
}: {
  tag: Tag;
  onUpdate: (changes: Partial<Omit<Tag, "id">>) => void;
  onDone?: () => void;
}) {
  const [iconInput, setIconInput] = useState("");
  const mode: TagAvatarStyle = tag.avatarStyle ?? "icon";
  const shape: TagAvatarShape = tag.avatarShape ?? "circle";
  const variant: TagAvatarVariant = tag.variant ?? "solid";
  const activeColor: TagAvatarColor =
    tag.customColor || !tag.color || !SDK_COLOR_SET.has(tag.color)
      ? "default"
      : (tag.color as TagAvatarColor);
  const isCustomized = !!(
    (tag.color && tag.color !== "default") ||
    tag.customColor ||
    (tag.avatarStyle && tag.avatarStyle !== "icon") ||
    (tag.avatarShape && tag.avatarShape !== "circle")
  );

  const applyCustomIcon = () => {
    const raw = iconInput.trim();
    if (!raw) return;
    onUpdate({ icon: normalizeCustomIcon(raw), avatarStyle: "icon" });
    setIconInput("");
    onDone?.();
  };

  return (
    <div
      className="flex w-[244px] flex-col gap-2.5 p-2"
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Live preview + Reset */}
      <div className="flex items-center justify-between gap-2 pb-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <TagAvatar tag={tag} size={26} />
          <span className="truncate text-[12px] font-medium text-[var(--noto-text)]">
            {tag.name}
          </span>
        </div>
        {isCustomized && (
          <button
            type="button"
            onClick={() =>
              onUpdate({
                color: "default",
                variant: "solid",
                avatarStyle: "icon",
                avatarShape: "circle",
                customColor: undefined,
              })
            }
            className="cursor-pointer rounded px-1.5 py-0.5 text-[10.5px] text-[var(--noto-text-tertiary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]"
          >
            Reset
          </button>
        )}
      </div>

      {/* Display style: Icon / Letter / Color only */}
      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--noto-text-tertiary)]">
          Display
        </span>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--noto-hover)] p-0.5">
          {(
            [
              { id: "icon", label: "Icon" },
              { id: "initial", label: "Letter" },
              { id: "color", label: "Color" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                // Switching to "color" when monochrome automatically gives a crisp default blue
                if (opt.id === "color" && (!tag.color || tag.color === "default") && !tag.customColor) {
                  onUpdate({ avatarStyle: "color", color: "info", variant: "solid" });
                } else {
                  onUpdate({ avatarStyle: opt.id });
                }
              }}
              className={cn(
                "cursor-pointer rounded-md py-1 text-[11px] font-medium transition-colors",
                mode === opt.id
                  ? "bg-[var(--noto-elevated)] text-[var(--noto-text)] shadow-xs"
                  : "text-[var(--noto-text-secondary)] hover:text-[var(--noto-text)]",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* SDK UI Semantic Colors + Soft/Solid + Shape */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--noto-text-tertiary)]">
            Theme Colors
          </span>
          <div className="flex items-center gap-1">
            {(["soft", "solid"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() =>
                  onUpdate({
                    variant: v,
                    customColor: undefined,
                    ...((!tag.color || tag.color === "default") && !tag.customColor ? { color: "info" } : {}),
                  })
                }
                className={cn(
                  "cursor-pointer rounded px-1.5 py-0.5 text-[10px] capitalize transition-colors",
                  !tag.customColor && variant === v && activeColor !== "default"
                    ? "bg-[var(--noto-active)] font-medium text-[var(--noto-text)]"
                    : "text-[var(--noto-text-tertiary)] hover:text-[var(--noto-text)]",
                )}
              >
                {v}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Default quiet outline */}
          <button
            type="button"
            title="Default (Minimal)"
            aria-label="Default color"
            onClick={() => onUpdate({ color: "default", customColor: undefined })}
            className={cn(
              "flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-[var(--noto-border-strong)] bg-[var(--noto-sidebar)] text-[9px] text-[var(--noto-text-tertiary)] transition-transform hover:scale-105",
              activeColor === "default" && !tag.customColor && "ring-2 ring-[var(--noto-text)] ring-offset-1 ring-offset-[var(--noto-elevated)]",
            )}
          >
            ○
          </button>
          {SDK_AVATAR_COLORS.map((c) => {
            const selected = !tag.customColor && activeColor === c.id;
            return (
              <button
                key={c.id}
                type="button"
                title={c.label}
                aria-label={c.label}
                onClick={() => onUpdate({ color: c.id, customColor: undefined, variant })}
                className={cn(
                  "flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-105",
                  selected && "ring-2 ring-[var(--noto-text)] ring-offset-1 ring-offset-[var(--noto-elevated)]",
                )}
              >
                <Avatar size={20} color={c.id} variant={variant} name=" " />
              </button>
            );
          })}
        </div>
      </div>

      {/* Bold Accent Swatches + Custom Color Picker */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--noto-text-tertiary)]">
            Bold Accents
          </span>
          <div className="flex items-center gap-1">
            {(
              [
                { id: "circle", label: "Circle" },
                { id: "rounded", label: "Square" },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onUpdate({ avatarShape: s.id })}
                className={cn(
                  "cursor-pointer rounded px-1.5 py-0.5 text-[10px] transition-colors",
                  shape === s.id
                    ? "bg-[var(--noto-active)] font-medium text-[var(--noto-text)]"
                    : "text-[var(--noto-text-tertiary)] hover:text-[var(--noto-text)]",
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {BOLD_ACCENT_SWATCHES.map((sw) => {
            const selected = tag.customColor?.toLowerCase() === sw.hex.toLowerCase();
            return (
              <button
                key={sw.hex}
                type="button"
                title={sw.label}
                aria-label={sw.label}
                onClick={() => onUpdate({ customColor: sw.hex, color: "default" })}
                className={cn(
                  "h-4 w-4 cursor-pointer rounded-full border border-white/15 transition-transform hover:scale-110",
                  selected && "ring-2 ring-[var(--noto-text)] ring-offset-1 ring-offset-[var(--noto-elevated)]",
                )}
                style={{ backgroundColor: sw.hex }}
              />
            );
          })}
          <label
            title="Custom color"
            className="relative flex h-4 w-4 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[var(--noto-border-strong)] bg-[conic-gradient(#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)] transition-transform hover:scale-110"
          >
            <input
              type="color"
              aria-label="Pick custom color"
              value={tag.customColor && /^#[0-9a-f]{6}$/i.test(tag.customColor) ? tag.customColor : "#0000ff"}
              onChange={(e) => onUpdate({ customColor: e.target.value, color: "default" })}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        </div>
      </div>

      {/* Icon grid + custom emoji/symbol/URL input (shown when Display = Icon) */}
      {mode === "icon" && (
        <div className="flex flex-col gap-1.5 border-t noto-border pt-2">
          <div className="flex flex-wrap gap-0.5">
            {NOTE_ICONS.map((o) => (
              <button
                key={o.id}
                type="button"
                title={o.label}
                onClick={() => {
                  onUpdate({ icon: o.id, avatarStyle: "icon" });
                }}
                className={cn(
                  "flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border transition-colors",
                  tag.icon === o.id
                    ? "border-[var(--noto-border-strong)] bg-[var(--noto-active)] text-[var(--noto-text)]"
                    : "border-transparent text-[var(--noto-text-secondary)] hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)]",
                )}
              >
                <NoteIcon id={o.id} className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <div className="flex-1">
              <Input
                size="sm"
                variant="soft"
                value={iconInput}
                onChange={(e) => setIconInput(e.target.value)}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && iconInput.trim()) applyCustomIcon();
                }}
                placeholder="Emoji, symbol, or URL…"
                aria-label="Custom tag icon"
              />
            </div>
            <Button
              color="secondary"
              variant="soft"
              size="sm"
              pill={false}
              disabled={!iconInput.trim()}
              onClick={applyCustomIcon}
            >
              Apply
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
