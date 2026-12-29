import { useState } from 'react';
import { BookmarkPlus } from 'lucide-react';
import { getSpeechText, PermissionTypes, Permissions } from 'librechat-data-provider';
import type { UserActionProps } from '@librechat/chat/react';
import SavePromptDialog from '~/components/Prompts/dialogs/SavePromptDialog';
import { useHasAccess, useLocalize } from '~/hooks';

/** "Save as prompt" on the user's own message, for people who may create prompts. */
export default function SavePromptButton({ message, renderButton }: UserActionProps) {
  const localize = useLocalize();
  const [open, setOpen] = useState(false);
  const canCreatePrompts = useHasAccess({
    permissionType: PermissionTypes.PROMPTS,
    permission: Permissions.CREATE,
  });

  if (!canCreatePrompts) {
    return null;
  }

  return (
    <>
      {renderButton({
        onClick: () => setOpen(true),
        title: localize('com_ui_save_prompt'),
        icon: <BookmarkPlus className="size-4.75" />,
      })}
      {open && (
        <SavePromptDialog open={open} onOpenChange={setOpen} messageText={getSpeechText(message)} />
      )}
    </>
  );
}
