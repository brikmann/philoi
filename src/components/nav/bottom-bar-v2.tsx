// The v2 bar's route constants. The bar itself is the v4 shell's floating bar now —
// components/v2/shell/floating-tab-bar.tsx (Home · Map · [Lock in] · Messages · Profile), mounted by
// components/nav/global-footer.tsx. These stay here because the Log, the story rail and the Agora
// import them.

/** The v2 composer. Opened from the top bar's ＋ (ShellTopBar), the story rail and empty states. */
export const V2_COMPOSE_HREF = '/compose';

/** THE one lock-in start route: the 4-tile picker. Center button + every "Start a lock-in" go here. */
export const V2_LOCKIN_HREF = '/lock-in';
