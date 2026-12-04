import type { Metadata } from "next";
import "./globals.css";
import { Shell } from "@/components/Shell";

export const metadata: Metadata = {
  title: "CrossCheck AI",
  description: "Сверка чертежей с расчётом: сечения и армирование колонн и балок",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru" data-theme="dark" data-anim="on">
      <body><Shell>{children}</Shell></body>
    </html>
  );
}
