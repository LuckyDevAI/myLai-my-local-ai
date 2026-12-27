import { createContext } from "react";

/** The Chat owns its controls; Shell places them directly underneath its Chat link. */
export const ChatSidebarHost = createContext<HTMLElement | null>(null);