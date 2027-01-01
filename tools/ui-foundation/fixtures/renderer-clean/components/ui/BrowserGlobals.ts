// window.pokebots belongs in the application adapter.
export const documentation = "window.pokebots";
export const viewport = () => window.innerWidth;
export const platformAction = (props: { pokebots: () => void }) => props.pokebots();
