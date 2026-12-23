/** Who the made-up store's chat is between, for the chat itself (`@bolusi/device`) and its lesson. */
import { directConversationId } from '@bolusi/schemas';

/** The person practising, whatever their role: a chat knows its people by ids of its own. */
export const PRACTICE_CHAT_ME = '01920000-0000-7000-8000-00000000c001';
export const PRACTICE_CHAT_MARIA = '01920000-0000-7000-8000-00000000c002';
export const PRACTICE_CHAT_OWNER = '01920000-0000-7000-8000-00000000c003';
export const PRACTICE_CHAT_STORE = '01920000-0000-7000-8000-00000000c101';

/** Maria's conversation with them, where a question of hers waits. */
export const PRACTICE_CHAT_WITH = directConversationId(PRACTICE_CHAT_ME, PRACTICE_CHAT_MARIA);
