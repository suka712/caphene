const time = (d: Date) =>
  d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

// "Now", "Today 14:00", "Tomorrow 09:30" or "Mon 5 Jan, 14:00".
export const formatSessionStart = (startsAt: string, now = new Date()) => {
  const start = new Date(startsAt);
  if (start <= now) return "Now";

  const day = (offset: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + offset);
    return d.toDateString();
  };
  if (start.toDateString() === day(0)) return `Today ${time(start)}`;
  if (start.toDateString() === day(1)) return `Tomorrow ${time(start)}`;

  const date = start.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return `${date}, ${time(start)}`;
};

export const formatDuration = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours}h`, rest && `${rest}m`].filter(Boolean).join(" ");
};

// The next half hour at least 30 minutes away, for <input type="datetime-local">.
export const defaultSessionStart = (now = new Date()) => {
  const d = new Date(now);
  d.setMinutes(d.getMinutes() + 30);
  d.setMinutes(d.getMinutes() > 30 ? 60 : d.getMinutes() > 0 ? 30 : 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
