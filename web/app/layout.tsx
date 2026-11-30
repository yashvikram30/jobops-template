import type { Metadata } from "next";
import { Bricolage_Grotesque } from "next/font/google";
import Sidebar from "@/components/Sidebar";
import "./globals.css";

const face = Bricolage_Grotesque({ subsets: ["latin"], variable: "--face", axes: ["opsz", "wdth"], display: "swap" });

export const metadata: Metadata = { title: "JobOps", description: "A local-first job-application pipeline" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={face.variable}>
      <body>
        <div className="shell">
          <Sidebar />
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
