import { it } from "node:test";
import assert from "node:assert/strict";
import type { KeyboardEvent } from "react";
import { masterFormEnter } from "./master-form-navigation";

// Small DOM doubles keep these navigation rules testable without a browser dependency.
class Field {
  tabIndex = 0;
  type = "text";
  disabled = false;
  readOnly = false;
  visible = true;
  expanded = false;
  focused = false;
  selected = false;
  matches(selector: string) {
    if (selector.includes(":disabled")) return this.disabled || this.readOnly || this.type === "hidden";
    return true;
  }
  getAttribute() { return this.expanded ? "true" : null; }
  getClientRects() { return this.visible ? [{}] : []; }
  closest() { return null; }
  focus() { this.focused = true; }
  select() { this.selected = true; }
}
class Input extends Field {}
class Textarea extends Field {}

function fixture(fields = [new Input(), new Input(), new Textarea()]) {
  let saves = 0;
  let prevented = false;
  let stopped = false;
  const save = { disabled: false };
  const form = { querySelectorAll: () => fields, querySelector: () => save, requestSubmit: () => { saves++; } };
  const event = { key: "Enter", defaultPrevented: false, repeat: false, nativeEvent: { isComposing: false }, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, target: fields[0], currentTarget: form,
    preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } };
  const run = () => {
    const originals = [globalThis.HTMLElement, globalThis.HTMLInputElement, globalThis.HTMLTextAreaElement];
    Object.assign(globalThis, { HTMLElement: Field, HTMLInputElement: Input, HTMLTextAreaElement: Textarea });
    try { masterFormEnter(event as unknown as KeyboardEvent<HTMLFormElement>); }
    finally { Object.assign(globalThis, { HTMLElement: originals[0], HTMLInputElement: originals[1], HTMLTextAreaElement: originals[2] }); }
  };
  return { fields, event, save, run, saves: () => saves, prevented: () => prevented, stopped: () => stopped };
}

it("Enter in the first Masters field moves to the next field without saving", () => {
  const f = fixture(); f.run();
  assert.equal(f.fields[1]?.focused, true);
  assert.equal(f.fields[1]?.selected, true);
  assert.equal(f.saves(), 0);
  assert.equal(f.prevented(), true);
  assert.equal(f.stopped(), true);
});
it("Enter on the final entry submits through the existing save path exactly once", () => {
  const f = fixture(); f.event.target = f.fields[2]; f.run();
  assert.equal(f.saves(), 1);
});
it("Enter skips disabled, hidden and read-only fields", () => {
  const fields = Array.from({ length: 5 }, () => new Input());
  const disabled = fields[1], hidden = fields[2], readonly = fields[3];
  if (!disabled || !hidden || !readonly) throw new Error("Missing test fields");
  disabled.disabled = true; hidden.visible = false; readonly.readOnly = true;
  const f = fixture(fields); f.run();
  assert.equal(fields[4]?.focused, true);
  assert.equal(disabled.focused, false);
  assert.equal(hidden.focused, false);
  assert.equal(readonly.focused, false);
  assert.equal(f.saves(), 0);
});
it("Shift+Enter preserves multiline Remarks instead of advancing or saving", () => {
  const f = fixture(); f.event.target = f.fields[2]; f.event.shiftKey = true; f.run();
  assert.equal(f.prevented(), false);
  assert.equal(f.saves(), 0);
});
it("Dropdown selection handled by a picker does not advance or save", () => {
  const f = fixture(); f.event.defaultPrevented = true; f.run();
  assert.equal(f.fields[1]?.focused, false);
  assert.equal(f.saves(), 0);
  const first = f.fields[0]; if (!first) throw new Error("Missing test field");
  f.event.defaultPrevented = false; first.expanded = true; f.run();
  assert.equal(f.fields[1]?.focused, false);
  assert.equal(f.prevented(), false);
});
it("Holding Enter or pressing it during text composition cannot save", () => {
  const f = fixture(); f.event.target = f.fields[2]; f.event.repeat = true; f.run();
  assert.equal(f.saves(), 0);
  f.event.repeat = false; f.event.nativeEvent.isComposing = true; f.run();
  assert.equal(f.saves(), 0);
});
it("Enter cannot submit while the existing Save button is disabled", () => {
  const f = fixture(); f.event.target = f.fields[2]; f.save.disabled = true; f.run();
  assert.equal(f.saves(), 0);
});