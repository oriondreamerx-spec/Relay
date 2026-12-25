function formatIcsUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    date.getUTCFullYear() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    "T" +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z"
  );
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

export function buildTaskIcs(params: {
  id: string;
  title: string;
  dueTime: string;
  matterTitle?: string | null;
  personName?: string | null;
  durationMinutes?: number;
}): string {
  const start = new Date(params.dueTime);
  if (Number.isNaN(start.getTime())) {
    throw new Error("无效的任务时间，无法生成日历文件");
  }
  const end = new Date(start.getTime() + (params.durationMinutes ?? 30) * 60 * 1000);
  const now = new Date();

  const descParts = [];
  if (params.matterTitle) descParts.push(`归属事项：${params.matterTitle}`);
  if (params.personName) descParts.push(`协作人：${params.personName}`);
  descParts.push("来源：Dawn（晨光）Personal AI Workspace");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Dawn//Personal AI Workspace//ZH",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-TIMEZONE:Asia/Shanghai",
    "BEGIN:VEVENT",
    `UID:dawn-task-${params.id}@dawn.local`,
    `DTSTAMP:${formatIcsUtc(now)}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(params.title)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join("\\n"))}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.join("\r\n") + "\r\n";
}
