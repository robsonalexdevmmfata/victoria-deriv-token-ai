import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { MessageCircle, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { VictoriaBot } from "@/hooks/use-victoria-bot";

const STORAGE_CHAT = "victoria.chat";

const SUGGESTIONS = [
  "Analisa as minhas últimas operações",
  "Que estratégia uso agora neste mercado?",
  "Sugere stake e stop loss para o meu saldo",
];

function VMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "grid shrink-0 place-items-center rounded-xl bg-primary font-bold text-primary-foreground shadow-glow",
        className,
      )}
      aria-hidden
    >
      V
    </div>
  );
}

export function ChatBubble({ bot }: { bot: VictoriaBot }) {
  const [open, setOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const loadedRef = useRef(false);
  const transport = useMemo(() => new DefaultChatTransport({ api: "/api/chat" }), []);

  const { messages, sendMessage, status, stop, setMessages } = useChat({
    transport,
    onError: (e) => toast.error(e.message || "A IA não conseguiu responder."),
  });
  const busy = status === "submitted" || status === "streaming";

  // Restore the single conversation saved in this browser.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_CHAT);
      if (raw) setMessages(JSON.parse(raw) as UIMessage[]);
    } catch {
      /* ignore corrupted history */
    }
    loadedRef.current = true;
  }, [setMessages]);

  useEffect(() => {
    if (!loadedRef.current || busy) return;
    localStorage.setItem(STORAGE_CHAT, JSON.stringify(messages.slice(-60)));
  }, [messages, busy]);

  useEffect(() => {
    if (open && !busy) textareaRef.current?.focus();
  }, [open, busy]);

  const send = (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    void sendMessage({ text: t }, { body: { context: bot.getAiContext() } });
  };

  const handleSubmit = (msg: PromptInputMessage) => send(msg.text);

  const clear = () => {
    if (busy) stop();
    setMessages([]);
    localStorage.removeItem(STORAGE_CHAT);
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-4 right-4 z-50 flex h-12 w-12 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground shadow-glow transition-transform hover:scale-105 sm:h-auto sm:w-auto sm:px-4 sm:py-3"
          aria-label="Abrir chat da Victoria IA"
        >
          <MessageCircle className="size-5" />
          <span className="hidden sm:inline">Falar com a IA</span>
        </button>
      )}

      {open && (
        <section
          className="fixed inset-x-2 bottom-2 z-50 flex h-[min(620px,calc(100dvh-1rem))] flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-[400px]"
          aria-label="Chat da Victoria IA"
        >
          <header className="flex items-center gap-3 border-b px-4 py-3">
            <VMark className="size-9" />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="font-semibold">
                Victoria <span className="text-primary">IA</span>
              </div>
              <div className="text-xs text-muted-foreground">Groq · vê o seu painel em tempo real</div>
            </div>
            <Button variant="ghost" size="icon" onClick={clear} aria-label="Nova conversa" title="Nova conversa">
              <RotateCcw />
            </Button>
            <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Fechar chat">
              <X />
            </Button>
          </header>

          <Conversation className="min-h-0 flex-1">
            <ConversationContent className="gap-5 px-4">
              {messages.length === 0 ? (
                <ConversationEmptyState
                  icon={<VMark className="size-12 text-xl" />}
                  title="Como posso ajudar?"
                  description="Pergunte sobre o mercado, as suas operações ou como errar menos."
                >
                  <div className="flex flex-col items-center gap-3">
                    <VMark className="size-12 text-xl" />
                    <div className="space-y-1 text-center">
                      <h3 className="font-semibold">Como posso ajudar?</h3>
                      <p className="text-sm text-muted-foreground">
                        Pergunte sobre o mercado, as suas operações ou como errar menos.
                      </p>
                    </div>
                    <div className="mt-2 flex w-full flex-col gap-2">
                      {SUGGESTIONS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => send(s)}
                          className="min-h-11 rounded-lg border bg-background/60 px-3 py-2 text-left text-sm hover:bg-accent"
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                </ConversationEmptyState>
              ) : (
                messages.map((m) => (
                  <Message key={m.id} from={m.role}>
                    <MessageContent
                      className={cn(
                        m.role === "user" &&
                          "group-[.is-user]:bg-primary group-[.is-user]:text-primary-foreground",
                      )}
                    >
                      {m.parts.map((p, i) =>
                        p.type === "text" ? <MessageResponse key={i}>{p.text}</MessageResponse> : null,
                      )}
                    </MessageContent>
                  </Message>
                ))
              )}
              {status === "submitted" && (
                <Message from="assistant">
                  <MessageContent>
                    <Shimmer>A analisar o seu painel…</Shimmer>
                  </MessageContent>
                </Message>
              )}
            </ConversationContent>
            <ConversationScrollButton />
          </Conversation>

          <div className="border-t p-3">
            <PromptInput onSubmit={handleSubmit}>
              <PromptInputTextarea ref={textareaRef} placeholder="Escreva a sua pergunta…" />
              <PromptInputFooter className="justify-end">
                <PromptInputSubmit status={status} onStop={stop} />
              </PromptInputFooter>
            </PromptInput>
          </div>
        </section>
      )}
    </>
  );
}
