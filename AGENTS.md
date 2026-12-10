<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Architecture rules
- Deriv integration uses the new Options API (developers.deriv.com): REST `GET /trading/v1/options/accounts` + `POST .../otp` with `Authorization: Bearer <PAT>` and `Deriv-App-ID`, then the OTP WebSocket; public market data uses `/ws/public`. Legacy `ws.derivws.com/websockets/v3` + `authorize` does not accept PAT tokens.
- Deriv calls run in the browser (Deriv allows CORS); the user's token is entered in the UI and never stored in code or project secrets — it is the end user's own credential.
- Socket handling lives in `src/lib/deriv/socket.ts` (reconnect, ping, req_id); bot rules are pure functions in `src/lib/bot/*` with tests in `bot-rules.test.ts`; `useVictoriaBot` wires them together — keep trading decisions out of components.
- Non-OTC execution uses closed M1 candles and the pure Forex risk gate; a generation-bound callback is rechecked after AI and proposal, so stopped or stale candidates cannot buy. Forex orders share the existing settlement and journal paths to avoid separate accounting.
