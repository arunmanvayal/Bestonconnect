import type { KeyboardEvent } from "react";

const FIELD_SELECTOR = "input, select, textarea, button[role='combobox']";

/** Entry navigation only; dropdown selection and explicit action buttons keep their own keys. */
export function masterFormEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing ||
    event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const form = event.currentTarget;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.matches(FIELD_SELECTOR)) return;
  if (target.getAttribute("aria-expanded") === "true") return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  const fields = Array.from(form.querySelectorAll<HTMLElement>(FIELD_SELECTOR)).filter(field =>
    !field.matches(":disabled, [readonly], input[type='hidden'], input[type='submit'], input[type='button'], input[type='reset']") &&
    field.tabIndex >= 0 && field.getClientRects().length > 0 && !field.closest("[hidden], [inert]")
  );
  const index = fields.indexOf(target);
  if (index < 0) return;
  const next = fields[index + 1];
  if (next) {
    next.focus();
    if ((next instanceof HTMLInputElement && ["text", "search", "tel", "url", "password"].includes(next.type)) || next instanceof HTMLTextAreaElement) next.select();
    return;
  }
  const save = form.querySelector<HTMLButtonElement>("button[type='submit']");
  if (save?.disabled) return;
  // requestSubmit retains required-field/type validation and the existing save path.
  if (save) form.requestSubmit(save);
  else form.requestSubmit();
}