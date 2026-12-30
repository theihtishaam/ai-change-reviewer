# Continue a review after edits

An agent corrects one part of a file while you review another. You can keep your decisions on unchanged edits and focus on what still needs attention.

1. Start `acr studio` at the root of a trusted checkout. Make decisions and save a review.
2. After further edits against the same base commit, open the latest snapshot. Select **History → Continue review** on an earlier snapshot with a saved draft.
3. Inspect the retained and reset paths, then choose **Continue with decisions**. A file can appear in both lists when only some decisions still match.
4. Review the pending items. Run the tests again for your new selection.

For example, you accept a calculation, leave a note on its hunk and reject a formatting change 30 lines below. An agent rewrites only the formatting. With an unchanged, uniquely anchored calculation hunk, the calculation stays accepted with its note. The rewritten formatting needs a new decision. A note about the **whole file** stays with the earlier snapshot.

## What can transfer

| Review item | Rule |
| --- | --- |
| Identical file | The path, type, permissions, before and after text, and all hunk headers and rows match. Renumbering dashboard IDs is safe. |
| Hunk in an edited file | Both versions modify the same regular file. Both line ranges, text, context, line endings and row types match exactly. The comparison requires a unique context line on each side in the original and both edited versions. A file boundary can stand in for one side. |
| Notes | A file note needs an identical file. A hunk note needs a matching hunk, even when the decision is pending. |
| New, shifted or ambiguous edits | Leave them pending. A line inserted above a hunk can shift its range and require another look. |
| Moves, mode changes, binary files and withheld content | Review separately. No decisions or notes transfer. |

The source draft must pass the usual snapshot and layout checks. A different base commit stops the transfer. Ignore flags, agent labels, test results and approval evidence are outside the draft. A match proves that the reviewed text and its local context still agree. Other edits may still affect behavior.

## Reading the preview

The first table shows the current file status and proposed status for each changed decision or note. The second table lists any earlier choices that could not transfer. A new file starts pending. An existing choice or nonempty note in the current review takes priority.

**Undo** restores the previous decisions in one step. Working files and the earlier draft remain unchanged. Normal JSON import still requires an exact snapshot match.

[Review Studio](studio.md) · [History and storage](timeline.md) · [Testing a selection](workbench-tests.md)
