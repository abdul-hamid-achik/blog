"use client";
import React, { isValidElement, useEffect, useRef, useState } from "react";

type EmbedProps = {
  children: React.ReactNode;
};

function getEmbeddedIframe(children: React.ReactNode) {
  for (const child of React.Children.toArray(children)) {
    if (isValidElement(child) && child.type === "iframe") {
      const props = child.props as { src?: string; title?: string };
      if (props.src) {
        return {
          src: props.src,
          title: props.title || "Embedded media",
        };
      }
    }
  }

  return null;
}

const Embed: React.FC<EmbedProps> = ({ children }) => {
  const embedRef = useRef<HTMLDivElement | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const embeddedIframe = getEmbeddedIframe(children);

  useEffect(() => {
    if (embeddedIframe || !embedRef.current) return;

    const scripts = Array.from(embedRef.current.getElementsByTagName("script"));
    scripts.forEach((script) => {
      const newScript = document.createElement("script");
      Array.from(script.attributes).forEach((attr) =>
        newScript.setAttribute(attr.name, attr.value),
      );
      script.parentNode?.replaceChild(newScript, script);
    });
  }, [children, embeddedIframe]);

  if (embeddedIframe) {
    if (isLoaded) {
      return (
        <div ref={embedRef} className="flex justify-center">
          {children}
        </div>
      );
    }

    return (
      <div className="mb-4 flex h-[175px] w-full max-w-[660px] items-center justify-center rounded-[10px] border border-border bg-card">
        <button
          type="button"
          onClick={() => setIsLoaded(true)}
          className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary active:scale-[0.98]"
        >
          <span aria-hidden="true">▶</span>
          {embeddedIframe.title}
        </button>
      </div>
    );
  }

  return (
    <div ref={embedRef} className="flex justify-center">
      {children}
    </div>
  );
};

export default Embed;
