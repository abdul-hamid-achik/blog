"use client";

import { createApolloClient } from "@/lib/apollo";
import { ApolloProvider } from "@apollo/client/react";
import type { ApolloClient } from "@apollo/client";
import { useEffect, useState, type ReactNode } from "react";

interface NextApolloProviderProps {
  children: ReactNode;
  locale: string;
}

export default function NextApolloProvider({
  children,
  locale,
}: NextApolloProviderProps) {
  const [clientState, setClientState] = useState<{
    locale: string;
    client: ApolloClient;
  }>(() => ({
    locale,
    client: createApolloClient(locale),
  }));

  if (clientState.locale !== locale) {
    setClientState({ locale, client: createApolloClient(locale) });
  }

  useEffect(() => {
    const activeClient = clientState.client;
    return () => {
      void activeClient.stop();
    };
  }, [clientState.client]);

  return (
    <ApolloProvider client={clientState.client}>{children}</ApolloProvider>
  );
}
