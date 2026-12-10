import { Toaster as Sonner, toast } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

// Universflow toast styling — dark glass, rose accents, mobile-safe positioning.
// Matches the rest of the app (Apple-Music bento + #FF2D55 rose system).
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="dark"
      className="toaster group"
      position="top-center"
      offset={16}
      duration={1800}
      visibleToasts={1}
      style={{ zIndex: 2147483000 }}
      icons={{
        success: (
          <span className="uf-toast-tick" aria-hidden>
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M7.5 12.5l3 3L16.5 9" /></svg>
          </span>
        ),
        info: (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="12" cy="12" r="9.5" />
            <path d="M12 16v-4.5" />
            <path d="M12 8h.01" />
          </svg>
        ),
        warning: (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 3.5L21 19.5H3L12 3.5z" />
            <path d="M12 10v4" />
            <path d="M12 17h.01" />
          </svg>
        ),
        error: (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="12" cy="12" r="9.5" />
            <path d="M15 9l-6 6M9 9l6 6" />
          </svg>
        ),
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: "uf-island",
          title: "uf-island-title",
          description: "uf-island-desc",
          icon: "uf-island-icon",
          content: "uf-island-content",
          actionButton: "uf-island-action",
          cancelButton: "uf-island-cancel",
          closeButton: "hidden",
        },
        style: {
          marginTop: 0,
        },
      }}
      {...props}
    />
  );
};

export { Toaster, toast };
