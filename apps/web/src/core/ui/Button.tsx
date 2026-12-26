/**
 * Buttons.
 *
 *   <Button variant="primary" icon="save">{t("x.save")}</Button>
 *   <Button variant="danger" icon="delete" onClick={remove}>{t("x.delete")}</Button>
 *   <IconButton icon="edit" label={t("x.edit")} onClick={edit} />          label = aria-label + tooltip
 *   <IconButton icon="eye" label={t("x.reveal")} pressed={revealed} />    toggle (aria-pressed)
 *
 * Targets are var(--hit) tall: 40 px with a mouse, 44 px by touch, 48 px inside the Table shell.
 * Variants: "secondary" (default, tonal), "primary" (accent fill, one per view), "ghost" (no fill), "danger" (red fill:
 * the step that does the damage or the deletion; a delete that still asks first is a ghost).
 */
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon.js";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  icon?: IconName;
  /** Icon after the text (e.g. "chevron-down", "forward"). */
  iconEnd?: IconName;
  children?: ReactNode;
}

function classes(...names: Array<string | false | undefined>) {
  return names.filter(Boolean).join(" ");
}

export const Button = /* @__PURE__ */ forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", icon, iconEnd, className, children, type = "button", ...rest }, ref,
) {
  return <button ref={ref} type={type} className={classes("ui-button", "ui-" + variant, className)} {...rest}>
    {icon && <Icon name={icon} />}
    {children}
    {iconEnd && <Icon name={iconEnd} />}
  </button>;
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  /** Required accessible name; also shown as a native tooltip. */
  label: string;
  variant?: ButtonVariant;
  /** Renders aria-pressed for toggle buttons. */
  pressed?: boolean;
}

export const IconButton = /* @__PURE__ */ forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, variant = "ghost", pressed, className, type = "button", title, ...rest }, ref,
) {
  return <button ref={ref} type={type} aria-label={label} title={title ?? label} aria-pressed={pressed}
    className={classes("ui-button", "ui-icon-button", "ui-" + variant, className)} {...rest}>
    <Icon name={icon} />
  </button>;
});
