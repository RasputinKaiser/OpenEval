import type { Metadata } from "next";
import "./globals.css";
import AtlasWatch from "@/components/AtlasWatch";
import WorkspaceNav from "@/components/WorkspaceNav";
import Sidebar from "@/components/Sidebar";
import { ToastProvider } from "@/components/ToastProvider";
import SidebarNavClient from "@/components/SidebarNavClient";
import MobileNav from "@/components/MobileNav";
import OnboardingOverlay from "@/components/OnboardingOverlay";

export const metadata: Metadata = {
  title: "Spektis | AI agent analytics and evaluations",
  description: "Spektis (formerly OpenEval): search coding-agent chats, inspect tool calls and compare reproducible evaluations locally.",
  manifest: "/manifest.json",
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-scroll-behavior: opts into Next's smooth-scroll handling and silences its deprecation warning
    <html lang="en" suppressHydrationWarning data-scroll-behavior="smooth">
      <head>
        <script dangerouslySetInnerHTML={{ __html: "if(window.self!==window.top&&location.pathname==='/collection/session'&&new URLSearchParams(location.search).get('desk')==='1')document.documentElement.classList.add('desk-frame');try{sessionStorage.removeItem('openeval.chunk-reload-attempt')}catch(e){};try{const t=localStorage.getItem('openeval-theme');if(t==='light'||(!t&&matchMedia('(prefers-color-scheme: light)').matches))document.documentElement.classList.add('light')}catch(e){}" }} />
      </head>
      <body className="min-h-screen bg-bg text-fg font-sans antialiased">
        <a href="#main" className="skip-link">Skip to content</a>
        <ToastProvider>
          <div className="flex min-h-screen flex-col md:flex-row">
            <Sidebar />
            {/* overflow-x-clip, not -hidden: hidden makes <main> a scroll container, which breaks position:sticky inside pages */}
            <main id="main" tabIndex={-1} className="flex-1 min-w-0 overflow-x-clip"><WorkspaceNav/>{children}</main>
          </div>
          <AtlasWatch/>
          <MobileNav />
          <SidebarNavClient />
          <OnboardingOverlay />
        </ToastProvider>
      </body>
    </html>
  );
}