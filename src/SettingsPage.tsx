import { useEffect, useState } from "react"
import type { WebHost } from "./host"
import { ProviderSettings } from "./Panels"
import { LayoutSettings } from "./ColumnLayout"
import { Icon } from "./Icons"
import "./SettingsPage.css"

export function SettingsPage({ host, settings }: { host: WebHost; settings: ReturnType<WebHost["settings"]> }) {
  const [section, setSection] = useState(() => location.hash === "#settings/layout" ? "layout" : "models")
  useEffect(() => {
    const navigate = () => setSection(location.hash === "#settings/layout" ? "layout" : "models")
    window.addEventListener("hashchange", navigate)
    return () => window.removeEventListener("hashchange", navigate)
  }, [])
  return <section className="settings-page" aria-label="设置">
    <nav className="settings-nav" aria-label="设置分类">
      <a href="#settings/models" aria-current={section === "models" ? "page" : undefined}><Icon name="chip" size={16}/>模型连接</a>
      <a href="#settings/layout" aria-current={section === "layout" ? "page" : undefined}><Icon name="panelRight" size={16}/>界面布局</a>
    </nav>
    <div className="settings-content">{section === "models" ? <ProviderSettings host={host} settings={settings}/> : <LayoutSettings/>}</div>
  </section>
}
