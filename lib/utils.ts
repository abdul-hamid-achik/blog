import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function getBaseURL() {
  return process.env.NODE_ENV === "production"
    ? "https://www.abdulachik.dev"
    : "http://localhost:3000";
}

const SAFE_INTERNAL_PATH_PATTERN =
  /^\/(?!\/)[A-Za-z0-9._~!$&'()*+,;=:@%/?#-]*$/;

export function isSafeInternalPath(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 500 &&
    SAFE_INTERNAL_PATH_PATTERN.test(value)
  );
}

export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const isProduction = process.env.NODE_ENV === "production";
