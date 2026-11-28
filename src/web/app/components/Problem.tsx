import { WarningCircleIcon } from "@/components/icons";
import { Alert, AlertDescription } from "@/components/ui/alert";

const PROBLEM = "The bot ran into a problem. Its log says what happened.";

/** Something went wrong; `message` when the bot said what, its log otherwise. */
export function Problem(props: { message?: string }) {
  return (
    <Alert variant="destructive">
      <WarningCircleIcon />
      <AlertDescription>{props.message ?? PROBLEM}</AlertDescription>
    </Alert>
  );
}
