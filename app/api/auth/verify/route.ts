import { createUser, setAuthCookie, verifyToken } from "@/lib/auth";
import { getLocalizedPath, type SiteLocale } from "@/lib/site-url";
import { getBaseURL, isProduction } from "@/lib/utils";
import { routing } from "@/routing";
import { NextRequest, NextResponse } from "next/server";

const CONFIRM_COPY = {
  en: {
    title: "Confirm your sign-in",
    heading: "Continue to abdulachik.dev",
    description:
      "Click the button below to verify your email and finish signing in.",
    action: "Verify email and continue",
    note: "This link expires in one hour and can be used only once.",
  },
  es: {
    title: "Confirma tu acceso",
    heading: "Continúa a abdulachik.dev",
    description:
      "Pulsa el botón de abajo para verificar tu correo y completar el acceso.",
    action: "Verificar correo y continuar",
    note: "Este enlace caduca en una hora y solo puede usarse una vez.",
  },
  ru: {
    title: "Подтвердите вход",
    heading: "Продолжить на abdulachik.dev",
    description:
      "Нажмите кнопку ниже, чтобы подтвердить почту и завершить вход.",
    action: "Подтвердить почту и продолжить",
    note: "Ссылка действует один час и может быть использована только один раз.",
  },
} as const;

function resolveLocale(locale: string | null | undefined): SiteLocale {
  return (
    routing.locales.find((supportedLocale) => supportedLocale === locale) ??
    routing.defaultLocale
  );
}

function redirectToLocalizedHome(
  locale: SiteLocale,
  searchParams: Record<string, string>,
) {
  const redirectUrl = new URL(getLocalizedPath(locale), getBaseURL());

  for (const [key, value] of Object.entries(searchParams)) {
    redirectUrl.searchParams.set(key, value);
  }

  return NextResponse.redirect(redirectUrl);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#039;";
      default:
        return character;
    }
  });
}

function renderConfirmationPage(locale: SiteLocale, token: string) {
  const copy = CONFIRM_COPY[locale];

  return `<!doctype html>
<html lang="${locale}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <title>${escapeHtml(copy.title)}</title>
    <style>
      body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f0e8;color:#20211f;font-family:Georgia,"Times New Roman",serif}
      main{width:min(32rem,calc(100vw - 2rem));border:1px solid #d4cebf;border-top:4px solid #9c3f25;background:#faf8f2;padding:2rem}
      h1{margin:0 0 1rem;font-size:2rem;font-weight:400;line-height:1.1}
      p{margin:0 0 1.25rem;color:#55554f;line-height:1.6}
      button{appearance:none;border:0;background:#9c3f25;color:#fffaf4;padding:.85rem 1.25rem;font-weight:700;cursor:pointer}
      small{display:block;margin-top:1.25rem;color:#65655e;line-height:1.5}
    </style>
  </head>
  <body>
    <main>
      <h1>${escapeHtml(copy.heading)}</h1>
      <p>${escapeHtml(copy.description)}</p>
      <form method="post" action="/api/auth/verify">
        <input type="hidden" name="token" value="${escapeHtml(token)}">
        <input type="hidden" name="locale" value="${locale}">
        <button type="submit">${escapeHtml(copy.action)}</button>
      </form>
      <small>${escapeHtml(copy.note)}</small>
    </main>
  </body>
</html>`;
}

export function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const locale = resolveLocale(searchParams.get("locale"));
  const token = searchParams.get("token");

  if (!token) {
    return redirectToLocalizedHome(locale, {
      error: "invalid-token",
    });
  }

  // Do not consume single-use tokens on GET: prefetchers and mail scanners
  // commonly request email links before the user clicks them.
  const response = new NextResponse(renderConfirmationPage(locale, token), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });

  return response;
}

export async function POST(request: NextRequest) {
  let locale: SiteLocale = routing.defaultLocale;
  let token: string | null = null;

  try {
    const formData = await request.formData();
    const formToken = formData.get("token");
    const formLocale = formData.get("locale");
    locale = resolveLocale(typeof formLocale === "string" ? formLocale : null);
    token = typeof formToken === "string" ? formToken : null;
  } catch {
    return redirectToLocalizedHome(locale, { error: "invalid-token" });
  }

  try {
    if (!token) {
      return redirectToLocalizedHome(locale, {
        error: "invalid-token",
      });
    }

    const email = await verifyToken(token);

    if (!email) {
      return redirectToLocalizedHome(locale, {
        error: "invalid-token",
      });
    }

    const userId = await createUser(email);

    await setAuthCookie(userId);

    if (!isProduction) {
      console.log("Magic-link authentication completed");
    }

    return redirectToLocalizedHome(locale, {
      verified: "true",
    });
  } catch (error) {
    console.error("Error in magic link verification:", error);
    return redirectToLocalizedHome(locale, {
      error: "verification-failed",
    });
  }
}
