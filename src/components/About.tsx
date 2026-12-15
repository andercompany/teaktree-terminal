// Credits. TradingView's licence requires its notice and a link to
// tradingview.com on a page users can see; this screen is that page.

export function About({ onClose }: { onClose: () => void }) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="dialog" role="dialog" aria-labelledby="about-title" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-header">
          <h2 id="about-title">About</h2>
          <button className="close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="dialog-body">
          <p>
            <b>teaktree terminal</b> <span className="num">0.1.0</span> · prototype
          </p>
          <p className="secondary">
            Free and open source under the GNU GPL v3. No account, no tracking. Your drawings stay on this computer.
          </p>
          <h3>Credits</h3>
          <ul>
            <li>
              Charts: TradingView Lightweight Charts™. Copyright (c) 2025 TradingView, Inc.{" "}
              <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
                tradingview.com
              </a>{" "}
              · Apache License 2.0
            </li>
            <li>Market data and asset names: Binance public data (no key, no account).</li>
            <li>Fonts: Instrument Sans, Geist Mono, IBM Plex Mono · SIL Open Font License 1.1</li>
            <li>Interface: React · MIT</li>
            <li>Code editor: CodeMirror · MIT</li>
            <li>Script sandbox: QuickJS (Fabrice Bellard, Charlie Gordon) via quickjs-emscripten · MIT</li>
          </ul>
          <p className="secondary">Prices are for analysis only, not financial advice.</p>
        </div>
      </div>
    </div>
  );
}
