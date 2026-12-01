import { Minus, Plus } from "lucide-react";
import { input } from "./ui";
import { Button } from "@/components/ui/button";

function shiftTime(value: string, minutes: number) {
  const [hours, mins] = value.split(":").map(Number);
  if (
    hours === undefined ||
    mins === undefined ||
    !Number.isFinite(hours) ||
    !Number.isFinite(mins)
  ) {
    return value;
  }
  const total = (hours * 60 + mins + minutes + 24 * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  compact?: boolean;
}

export function TimeControl({ value, onChange, label, disabled = false, compact = false }: Props) {
  return (
    <div className={compact ? "grid min-w-39 grid-cols-[128px_24px] grid-rows-2 gap-x-1" : "flex items-center gap-1"}>
      <Button
        variant="outline"
        size="icon"
        type="button"
        onClick={() => onChange(shiftTime(value || "06:00", -15))}
        disabled={disabled}
        aria-label={`${label} 15 minutes earlier`}
        title="15 minutes earlier"
        className={compact ? "col-start-2 row-start-2 h-5 w-6 rounded-sm text-muted-foreground" : "h-11 w-11 shrink-0 text-muted-foreground"}
      >
        <Minus size={14} />
      </Button>
      <input
        type="time"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        className={`${input} ${compact ? "col-start-1 row-span-2 row-start-1 h-10 w-32! min-w-0 px-2 py-1" : "h-11 min-w-32 px-3 py-2"} text-center font-bold tabular-nums disabled:opacity-50`}
      />
      <Button
        variant="outline"
        size="icon"
        type="button"
        onClick={() => onChange(shiftTime(value || "06:00", 15))}
        disabled={disabled}
        aria-label={`${label} 15 minutes later`}
        title="15 minutes later"
        className={compact ? "col-start-2 row-start-1 h-5 w-6 rounded-sm text-muted-foreground" : "h-11 w-11 shrink-0 text-muted-foreground"}
      >
        <Plus size={14} />
      </Button>
    </div>
  );
}
