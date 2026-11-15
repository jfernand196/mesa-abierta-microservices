// shadcn/ui Sonner (notificaciones), sin temas: Mesa Abierta es solo modo claro.
import { Toaster as Sonner, type ToasterProps } from "sonner";

export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="top-center"
      toastOptions={{
        classNames: {
          toast: "!rounded-xl !border-gray-200 !font-sans !text-gray-900",
          success: "[&_[data-icon]]:!text-ok-700",
          error: "[&_[data-icon]]:!text-out-700",
        },
      }}
      {...props}
    />
  );
}
