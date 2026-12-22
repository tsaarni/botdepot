/**
 * `ReadingCard`, the composer's place while an earlier conversation is read: prompts go to the
 * current conversation, so the card asks to resume the one shown or go back first.
 */
import type { EarlierConversation } from "../../../protocol/ws-ui.ts";
import { conversationLabel, conversationMeta } from "../../components/conversation-switcher.tsx";
import { AppIcon } from "../../controls/app-icon.tsx";
import { Button } from "../../controls/button.tsx";
import { DockCard } from "./dock-card.tsx";

export interface ReadingCardProps {
  conversation: EarlierConversation;
  /** The agent can reopen it now, so Resume is offered. */
  canResume: boolean;
  onResume: () => void;
  onBack: () => void;
}

export function ReadingCard({ conversation, canResume, onResume, onBack }: ReadingCardProps) {
  return (
    <DockCard
      name="reading-card"
      last
      tone="quiet"
      icon="clock"
      title="Reading an earlier conversation"
      context={`${conversationLabel(conversation)} · ${conversationMeta(conversation)}`}
      aside={
        <>
          <Button size="small" variant="ghost" onClick={onBack}>
            Back to current
          </Button>
          {canResume && conversation.resumable && (
            <Button size="small" variant="primary" onClick={onResume}>
              <AppIcon name="return" />
              Resume
            </Button>
          )}
        </>
      }
    />
  );
}
