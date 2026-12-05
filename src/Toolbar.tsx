import { type Tool, TOOL_LABELS, TOOLS } from "@/settings";

interface Props {
  tool: Tool;
  paintLimitReached: boolean;
  onChange: (tool: Tool) => void;
}

export const Toolbar = ({ tool, paintLimitReached, onChange }: Props) => (
  <div className="pointer-events-none absolute inset-x-0 top-14 flex flex-col items-center gap-1 sm:top-4">
    <div
      role="group"
      aria-label="Tool"
      className="pointer-events-auto flex gap-1 rounded-lg bg-black/60 p-1"
    >
      {TOOLS.map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={name === tool}
          className="rounded px-3 py-1.5 text-sm font-medium text-white hover:bg-white/20 aria-pressed:bg-white aria-pressed:text-gray-900"
          onClick={() => {
            onChange(name);
          }}
        >
          {TOOL_LABELS[name]}
        </button>
      ))}
    </div>
    {paintLimitReached ? (
      <p
        role="status"
        className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900"
      >
        Particle limit reached
      </p>
    ) : null}
  </div>
);
