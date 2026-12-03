import { dataBr, dataLocal, hora } from "@/lib/formato";

export const quando = (iso: string) => `${dataBr(dataLocal(iso))} às ${hora(iso)}`;

/** "há 5 min", "há 3 h", "há 2 dias". */
export function ha(iso: string | null | undefined, agora = Date.now()) {
  if (!iso) return "nunca";
  const min = Math.max(0, Math.round((agora - Date.parse(iso)) / 60_000));
  if (min < 1) return "agora há pouco";
  if (min < 60) return `há ${min} min`;
  if (min < 48 * 60) return `há ${Math.round(min / 60)} h`;
  return `há ${Math.round(min / 1440)} dias`;
}
