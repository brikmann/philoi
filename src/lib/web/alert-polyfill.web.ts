import { Alert, type AlertButton } from 'react-native';

// react-native-web ships Alert.alert as an empty function, so on web every one of the app's
// Alert.alert calls (sign-out and delete confirms, errors, "already yours") did nothing at all. This
// maps them onto the browser's own dialogs, once, at startup.
//
//   no buttons / one button  → window.alert, then that button's onPress
//   one real choice + cancel → window.confirm: OK runs the choice, Cancel runs cancel
//   several real choices     → one confirm per choice, in order, until one is accepted. A single
//                              OK/Cancel can't say WHICH of two actions was meant, and guessing could
//                              run a destructive one nobody picked, so each is asked by name.
//
// A button with style 'cancel' counts as cancel; with none marked, Cancel just closes.
function text(title: string, message?: string): string {
  return message ? `${title}\n\n${message}` : title;
}

function webAlert(title: string, message?: string, buttons?: AlertButton[]): void {
  if (typeof window === 'undefined') return;
  const all = buttons ?? [];
  const cancel = all.find((b) => b.style === 'cancel');
  const choices = all.filter((b) => b !== cancel);

  if (choices.length === 0) {
    window.alert(text(title, message));
    cancel?.onPress?.();
    return;
  }
  if (choices.length === 1 && !cancel) {
    window.alert(text(title, message));
    choices[0].onPress?.();
    return;
  }
  if (choices.length === 1) {
    if (window.confirm(text(title, message))) choices[0].onPress?.();
    else cancel?.onPress?.();
    return;
  }
  for (const choice of choices) {
    if (window.confirm(text(title, message) + `\n\n${choice.text ?? 'OK'}?`)) {
      choice.onPress?.();
      return;
    }
  }
  cancel?.onPress?.();
}

Alert.alert = webAlert as typeof Alert.alert;

export {};
