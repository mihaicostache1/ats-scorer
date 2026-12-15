"use client";

import * as React from "react";
import {
  Controller,
  type ControllerProps,
  type FieldPath,
  type FieldValues,
  FormProvider,
  useFormContext,
} from "react-hook-form";
import { cn } from "@/lib/utils";

const Form = FormProvider;

type FormFieldContextValue<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
> = {
  name: TName;
};

const FormFieldContext = React.createContext<FormFieldContextValue>({} as FormFieldContextValue);

const FormField = <
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
  TTransformedValues = TFieldValues,
>({
  ...props
}: ControllerProps<TFieldValues, TName, TTransformedValues>) => {
  return (
    <FormFieldContext.Provider value={{ name: props.name }}>
      <Controller {...(props as unknown as ControllerProps<TFieldValues, TName>)} />
    </FormFieldContext.Provider>
  );
};

const useFormField = () => {
  const fieldContext = React.useContext(FormFieldContext);
  const itemContext = React.useContext(FormItemContext);
  const { getFieldState, formState } = useFormContext();

  const fieldState = getFieldState(fieldContext.name, formState);

  if (!fieldContext) {
    throw new Error("useFormField should be used within <FormField>");
  }

  const { id, describedBy, register } = itemContext;

  return {
    id,
    describedBy,
    register,
    name: fieldContext.name,
    formItemId: `${id}-form-item`,
    formDescriptionId: `${id}-form-item-description`,
    formMessageId: `${id}-form-item-message`,
    ...fieldState,
  };
};

type FormItemContextValue = {
  id: string;
  /** Ids of the description and message that are actually on the page, in reading order. */
  describedBy: string[];
  /** Called by a description or message while it is rendered; returns the cleanup. */
  register: (id: string) => () => void;
};

const FormItemContext = React.createContext<FormItemContextValue>({} as FormItemContextValue);

const FormItem = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => {
    const id = React.useId();
    const [present, setPresent] = React.useState<string[]>([]);
    const register = React.useCallback((target: string) => {
      setPresent((prev) => (prev.includes(target) ? prev : [...prev, target]));
      return () => setPresent((prev) => prev.filter((x) => x !== target));
    }, []);
    // The description comes before the message in the DOM, so it is read first.
    const describedBy = [`${id}-form-item-description`, `${id}-form-item-message`].filter((x) =>
      present.includes(x)
    );

    return (
      <FormItemContext.Provider value={{ id, describedBy, register }}>
        <div ref={ref} className={cn("space-y-1.5", className)} {...props} />
      </FormItemContext.Provider>
    );
  }
);
FormItem.displayName = "FormItem";

const FormLabel = React.forwardRef<HTMLLabelElement, React.LabelHTMLAttributes<HTMLLabelElement>>(
  ({ className, ...props }, ref) => {
    const { error, formItemId } = useFormField();

    return (
      <label
        ref={ref}
        className={cn(
          "text-foreground text-[13px] leading-none font-medium peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
          error && "text-destructive",
          className
        )}
        htmlFor={formItemId}
        {...props}
      />
    );
  }
);
FormLabel.displayName = "FormLabel";

/**
 * Wires the control (its only child) to the surrounding label and messages: the `id` the
 * `<FormLabel htmlFor>` points at, plus `aria-describedby` / `aria-invalid`. The attributes go
 * on the control itself — not a wrapper — so the label actually names the input.
 */
const FormControl = ({
  children,
}: {
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
}) => {
  const { error, formItemId, describedBy } = useFormField();

  return React.cloneElement(children, {
    id: formItemId,
    // Only ids that exist: pointing at an element that isn't rendered is an invalid reference.
    "aria-describedby": describedBy.length ? describedBy.join(" ") : undefined,
    "aria-invalid": !!error,
  });
};

const FormDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => {
  const { formDescriptionId, register } = useFormField();
  React.useEffect(() => register?.(formDescriptionId), [register, formDescriptionId]);

  return (
    <p
      ref={ref}
      id={formDescriptionId}
      className={cn("text-muted-foreground text-xs", className)}
      {...props}
    />
  );
});
FormDescription.displayName = "FormDescription";

const FormMessage = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, children, ...props }, ref) => {
  const { error, formMessageId, register } = useFormField();
  const body = error ? String(error?.message ?? "") : children;
  const shown = Boolean(body);
  React.useEffect(
    () => (shown ? register?.(formMessageId) : undefined),
    [shown, register, formMessageId]
  );

  if (!body) {
    return null;
  }

  return (
    <p
      ref={ref}
      id={formMessageId}
      role="alert"
      className={cn("text-destructive text-xs font-medium", className)}
      {...props}
    >
      {body}
    </p>
  );
});
FormMessage.displayName = "FormMessage";

export {
  useFormField,
  Form,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
  FormField,
};
