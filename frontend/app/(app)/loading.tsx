import { Loading } from "@/components/ui";

/** Пока Next.js подгружает страницу (проект, чертёж, расчёт по id), меню и шапка остаются на месте. */
export default function AppLoading() {
  return <Loading />;
}
