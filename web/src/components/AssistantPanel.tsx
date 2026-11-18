import { AI_LIMITS } from "@alegra-free-lunch/shared/api";
import { CheckCircle2, Download, RotateCcw, Send, Sparkles, XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import {
  csvFilename,
  historyOf,
  isExpired,
  remainingSuggestions,
  THINKING_SLOW_MS,
  thinkingText,
  tableColumns,
  type ChatMessage,
} from "../lib/assistant";
import { downloadCsv, toCsv } from "../lib/csv";
import { Button } from "./ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

interface AssistantPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Tras confirmar un borrador: consulta el tablero sin esperar al siguiente ciclo. */
  onOrdered: () => void;
}

function AnswerTableView({ table }: { table: NonNullable<ChatMessage["table"]> }) {
  const exportCsv = () =>
    downloadCsv(csvFilename(table.title), toCsv(table.rows, tableColumns(table)));
  return (
    <div className="mt-3 grid gap-2">
      <div className="flex items-center gap-2">
        <p className="mr-auto text-sm font-medium">{table.title}</p>
        <Button variant="ghost" onClick={exportCsv} aria-label={`Exportar ${table.title} a CSV`}>
          <Download aria-hidden="true" /> CSV
        </Button>
      </div>
      <div className="max-h-72 overflow-auto rounded-lg border border-gray-200 bg-white">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {table.columns.map((column) => (
                <TableHead key={column}>{column}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((row, i) => (
              <TableRow key={i}>
                {row.map((cell, j) => (
                  <TableCell key={j}>{cell}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

interface DraftCardProps {
  message: ChatMessage;
  onConfirm: (message: ChatMessage) => Promise<void>;
}

/** Borrador de `propose_order`: el pedido real solo se crea con este clic (ADR-07). */
function DraftCard({ message, onConfirm }: DraftCardProps) {
  const [busy, setBusy] = useState(false);
  const draft = message.draft;
  if (!draft) return null;
  const expired = isExpired(draft, new Date());
  const confirm = async () => {
    setBusy(true);
    await onConfirm(message);
    setBusy(false);
  };
  return (
    <div className="mt-3 grid gap-2 rounded-lg border border-brand-100 bg-white p-3">
      <p className="text-sm">
        Borrador: <strong>{draft.dishes}</strong> {draft.dishes === 1 ? "plato" : "platos"}
      </p>
      {message.confirmed ? (
        <p className="flex items-center gap-1.5 text-sm text-green-700">
          <CheckCircle2 className="size-4" aria-hidden="true" /> Pedido confirmado
        </p>
      ) : (
        <Button
          variant="secondary"
          disabled={busy || expired}
          onClick={() => void confirm()}
          className="border-brand-700 text-brand-700"
        >
          {expired ? "Borrador vencido" : busy ? "Confirmando…" : "Confirmar pedido"}
        </Button>
      )}
    </div>
  );
}

function EmptyChat() {
  return (
    <div className="grid gap-3 py-6 text-center">
      <Sparkles className="mx-auto size-8 text-brand-700" aria-hidden="true" />
      <p className="text-sm text-gray-600">
        Pregúntame por el inventario, las órdenes, las compras o las recetas. También puedo preparar
        un pedido para que lo confirmes.
      </p>
    </div>
  );
}

interface SuggestionsProps {
  questions: string[];
  disabled: boolean;
  onPick: (question: string) => void;
}

/** Fila de preguntas sugeridas sobre el campo de texto; en celular se desliza de lado. */
function Suggestions({ questions, disabled, onPick }: SuggestionsProps) {
  if (questions.length === 0) return null;
  return (
    <div
      className="flex gap-2 overflow-x-auto border-t border-gray-200 px-3 pt-3"
      aria-label="Preguntas sugeridas"
    >
      {questions.map((question) => (
        <Button
          key={question}
          variant="secondary"
          disabled={disabled}
          onClick={() => onPick(question)}
          className="min-h-9 shrink-0 px-3"
        >
          {question}
        </Button>
      ))}
    </div>
  );
}

/** Se monta al empezar a esperar y se desmonta al responder: el reloj arranca de cero cada vez. */
function ThinkingStatus() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), THINKING_SLOW_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return <p className="text-sm text-gray-500">{thinkingText(slow ? THINKING_SLOW_MS : 0)}</p>;
}

function Bubble({ message, onConfirm }: DraftCardProps) {
  const mine = message.role === "user";
  return (
    <div
      className={
        mine
          ? "ml-8 justify-self-end rounded-2xl bg-brand-700 px-4 py-2 text-sm text-white"
          : "mr-4 rounded-2xl bg-gray-100 px-4 py-3 text-sm whitespace-pre-line text-gray-900"
      }
    >
      {message.text}
      {message.table ? <AnswerTableView table={message.table} /> : null}
      <DraftCard message={message} onConfirm={onConfirm} />
    </div>
  );
}

/** Panel lateral del asistente (PLANNING §6 y §7): chat con tablas exportables y borradores. */
export function AssistantPanel({ open, onOpenChange, onOrdered }: AssistantPanelProps) {
  const [conversationId, setConversationId] = useState(() => crypto.randomUUID());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [thinking, setThinking] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  // Con llaves: en Chrome reciente scrollIntoView devuelve una Promise y React tomaría el valor
  // devuelto como función de limpieza.
  useEffect(() => {
    void endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, thinking]);

  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || thinking) return;
    const history = historyOf(messages);
    setMessages((m) => [...m, { id: crypto.randomUUID(), role: "user", text: trimmed }]);
    setQuestion("");
    setThinking(true);
    try {
      const answer = await api.ask({ conversationId, question: trimmed, history });
      setMessages((m) => [...m, { id: crypto.randomUUID(), role: "assistant", ...answer }]);
    } catch (error) {
      setMessages((m) => [
        ...m,
        { id: crypto.randomUUID(), role: "assistant", text: (error as Error).message },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const confirm = async (message: ChatMessage) => {
    if (!message.draft) return;
    try {
      const { quantity } = await api.confirmDraft(message.draft.id);
      setMessages((m) => m.map((x) => (x.id === message.id ? { ...x, confirmed: true } : x)));
      toast.success(`Pedido de ${quantity} ${quantity === 1 ? "plato" : "platos"} creado`);
      onOrdered();
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  // Sin confirmación: borra el chat y empieza otra conversación para el modelo.
  const newConversation = () => {
    setMessages([]);
    setQuestion("");
    setConversationId(crypto.randomUUID());
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-gray-900/30" />
        <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-white shadow-xl sm:max-w-md">
          <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-3">
            <Sparkles className="size-5 text-brand-700" aria-hidden="true" />
            <DialogPrimitive.Title className="mr-auto font-semibold">
              Asistente
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              Preguntas sobre la operación del restaurante en lenguaje natural
            </DialogPrimitive.Description>
            <button
              type="button"
              onClick={newConversation}
              // Vacío no hay nada que limpiar; mientras piensa, la respuesta caería en el chat nuevo.
              disabled={messages.length === 0 || thinking}
              className="focus-ring rounded-md p-1 text-gray-500 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-gray-500"
              aria-label="Nueva conversación"
              title="Nueva conversación"
            >
              <RotateCcw className="size-5" aria-hidden="true" />
            </button>
            <DialogPrimitive.Close
              className="focus-ring rounded-md p-1 text-gray-500 hover:text-gray-900"
              aria-label="Cerrar"
            >
              <XIcon className="size-5" />
            </DialogPrimitive.Close>
          </div>

          <div
            className="grid flex-1 content-start gap-3 overflow-y-auto px-4 py-4"
            aria-live="polite"
          >
            {messages.length === 0 ? <EmptyChat /> : null}
            {messages.map((message) => (
              <Bubble key={message.id} message={message} onConfirm={confirm} />
            ))}
            {thinking ? <ThinkingStatus /> : null}
            <div ref={endRef} />
          </div>

          <Suggestions
            questions={remainingSuggestions(messages)}
            disabled={thinking}
            onPick={(q) => void ask(q)}
          />
          <form onSubmit={submit} className="flex gap-2 p-3">
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={AI_LIMITS.questionMaxLength}
              placeholder="Escribe tu pregunta"
              aria-label="Pregunta para el asistente"
              className="min-h-11 flex-1 rounded-lg border border-gray-300 px-3 text-base focus:border-brand-700 focus:outline-none sm:text-sm"
            />
            <Button
              type="submit"
              variant="primary"
              disabled={thinking || !question.trim()}
              aria-label="Enviar"
            >
              <Send aria-hidden="true" />
            </Button>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
