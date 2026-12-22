# Identify synced checklists and items with Obsidian block IDs

- Status: Accepted
- Date: 2026-12-21
- Amended: 2026-12-22 (#9, #10, #20, #47)

## Context

The plugin keeps copies of one checklist in sync across notes. The same text in two places
does not make them the same checklist. Editing an item's text must keep the item's identity,
so that the edit can reach the other copies. That needs markers in the note. The markers must
stay out of the way in Reading view and must survive copy, paste and moving lines.

The owner wants two levels of sync:

- **Whole sync**: a list marked with a checklist ID. Adding, removing, reordering and nesting
  items, as well as their text and check state, are synced between all copies of the list.
- **Partial sync**: a single item line with its item ID, placed anywhere. Only that item's
  check state and text are synced. This is called a mirror.

This ADR fixes the note format and the sync rules that the parser (#7), index (#8), sync (#9,
#10) and the commands (#11, #12, #13, #20) build on. The owner chose each option below.

## Decision

### Example

A synced checklist (whole sync) as it appears in a note:

```markdown
- Bring these on every trip
- [ ] Passport ^ci-p3x7ka
  - expires 2030, check before booking
  - [ ] Visa ^ci-v4b2mq
- [x] Charger ^ci-x9a0de
- [-] Umbrella ^ci-q2m8zt

^ck-k7f2m9qa
```

A mirror of one item (partial sync) in another note, for example a daily note:

```markdown
## Today

- [ ] Book the hotel
- [ ] Passport ^ci-p3x7ka
  - renew at the city office
```

- `^ck-k7f2m9qa` is the checklist ID. Every copy of this checklist, in any note, ends with the
  same line.
- `^ci-p3x7ka` and the IDs like it are item IDs. They are the same in every copy and every
  mirror.
- `- Bring these on every trip` comes before the first task, so it is the preamble. It is
  synced, but it has no ID.
- `- expires 2030, check before booking` has no checkbox, so it belongs to `Passport`. It is
  synced and moved together with that item, and it has no ID.
- In the daily note, `Passport` is a mirror. Its check state, its text and the line under it
  (`renew at the city office`) are synced with `Passport` in every copy of the checklist and in
  every other mirror. `Book the hotel` has no item ID and is not synced.

### Checklist ID

- A line that holds only `^ck-<id>`, after the list, with one blank line between them. This is
  Obsidian's syntax for a block ID on a whole list. Links such as `[[Note#^ck-k7f2m9qa]]` work.
- `<id>` is 8 random characters from `[a-z0-9]`, made with Web Crypto. The parser accepts any
  block ID that matches `ck-[A-Za-z0-9-]+`.
- Checklists have no name or label. Lists and pickers (#12, #13) show the first items and the
  note the checklist is in.

### Item ID

- Each item is a task line (a list item with `[c]`, where `c` is any one character) that ends
  with ` ^ci-<id>`. This is Obsidian's syntax for a block ID on one list item.
- `<id>` is 6 random characters from `[a-z0-9]`, made with Web Crypto and checked against the
  index so that it is unique in the vault. The parser accepts any block ID that matches
  `ci-[A-Za-z0-9-]+`.
- Item IDs are unique in the vault, not only within one checklist. That lets a mirror be
  found anywhere.
- The `ci-` prefix tells item IDs apart from block IDs the user writes. A block ID without the
  prefix is never synced.
- Identity comes only from the IDs. Text never decides identity. If the user deletes an item
  ID by hand, that counts as removing the old item and adding a new one.

### Checklist boundaries

- The checklist is the list that ends just above the blank line before the `^ck-` line.
- Going up from there, it stops after the nearest blank line, heading, or line that is neither
  a list item nor indented under one. If none comes first, it starts at the top of the note,
  or after the frontmatter if there is one. So a blank line or a heading starts a different
  checklist.
- A list with blank lines between its items (a loose list) is not supported. Only the part
  after the last blank line belongs to the checklist.
- Blank lines or text can also split a copy by accident, into two or more parts. If a list above a
  copy, with only blank lines, text and other lists between them, holds an item of the checklist that
  the copy lacks, that is a diagnostic. Then the copy and every list above it with items of the
  checklist stop syncing until the user joins them. A heading, a code block or another `^ck-` line
  between them means that the user split the list on purpose: the items above it are then removed
  from the checklist.
- Lines inside fenced code blocks and frontmatter are never part of a checklist or a mirror.
- List markers `-`, `*`, `+` and ordered markers (`1.`, `1)`) are all allowed.
- Task lines are items. Nesting comes from indentation. A task nested under a task is a child
  item.
- Lines without a checkbox (plain bullets, continuation lines) have no ID. They belong to the
  nearest task line above them and are synced as part of that item. When the item moves, they
  move with it.
- Lines without a checkbox before the first task line are the checklist's preamble. The
  preamble is synced as one block of text.
- Indentation width, bullet character and numbering are each copy's own formatting. A write
  keeps the formatting of the copy it writes to and renumbers ordered lists from that copy's
  first number.

### Several copies in one note

The same checklist may appear more than once in one note, and every copy is synced. The block
IDs then repeat in that note, so a link to one of them may open either copy. This is a known
limit. The same applies to mirrors.

### Check states

The character inside the brackets is synced exactly as written. `x` and `X` are different
states, and custom states such as `[-]`, `[/]` and `[?]` reach the other copies as they are.
The plugin does not interpret states.

### Mirrors (partial sync)

Every line with an item ID is one occurrence of that item. An occurrence is a **list item**
when it is the first occurrence of the ID in a copy of the item's own checklist. Every other
occurrence is a **mirror**:

- a task line with the ID outside any synced checklist, in any note;
- a task line with the ID inside a copy of a different synced checklist;
- a second or later occurrence of the ID in one copy of its own checklist.

The item's own checklist is the one that holds it in the base. If there is no base and the ID
appears in the lists of two different checklists, those occurrences are diagnostics.

Rules for mirrors:

- Sync goes both ways. Checking a mirror or editing its text updates the item in every copy of
  the checklist and in every other mirror, and the other way round.
- A mirror syncs the check state and the text. The text is the task line without its ID, plus
  the lines without a checkbox that belong to it. Nested tasks under a mirror are synced
  through their own item IDs, if they have one.
- A mirror nests every line under its task line, also those that are not nested under the item in
  the checklist. Otherwise a mirror inside a copy could change the depth of the items below it.
- A mirror may lack lines without that being a change: a task line pasted alone has none, and a
  copy that lost its `^ck-` line keeps only those above the first line that is not nested. If a
  mirror has no lines, or just the lines above the first one that is not nested in the base (or in
  what the mirror was last in step with), its state and text still sync, and sync adds the missing
  lines to it. So removing all lines of an item in a mirror brings them back; remove them in a copy.
  Other changes to the lines of a mirror sync as usual. Without a base, a newest mirror that lacks
  lines takes those of the newest list item, or else of the newest mirror that has some.
- Only the copies of the checklist decide whether an item exists and where it is. A mirror
  stays where the user put it, never adds the item to other copies, and is never moved by sync.
- When an item is removed from the checklist, its mirrors stay and keep syncing with each
  other. Editing a mirror does not bring the item back into the checklist.
- To make a mirror, copy an item line together with its ID. There is no command for it in v1.

```markdown
<!-- Trip note -->
- [ ] Passport ^ci-p3x7ka
- [x] Charger ^ci-x9a0de

^ck-k7f2m9qa

<!-- Daily note -->
- [x] Passport ^ci-p3x7ka
```

The user checked `Passport` in the daily note, so `Passport` becomes `[x]` in every copy of
`ck-k7f2m9qa`. The daily note does not get `Charger`.

### Source of truth

- Every copy and every mirror is equal. The notes are the only source of truth, so Obsidian
  Sync, git and other file sync work with no extra setup.
- The plugin keeps a base snapshot: for each checklist ID, its structure (which items, in what
  order and nesting) and preamble as last synced, and for each item ID, its check state and
  text as last synced. It is stored in plugin data (`saveData`) and is only a cache. If it is
  lost, or another device replaces it, merges fall back to the newest copy (see below). Entries
  with no copies or mirrors left are removed when the index is rebuilt.
- The base also remembers what fell behind: for each note that sync could not read or write while
  something changed, the content of the items and the structure and preamble of the checklists that
  the note was last in step with (see "Deleted copies, pasted copies and broken markers").

### Conflicts

When a copy or mirror changes, the plugin merges every occurrence against the base, three ways,
item by item and field by field:

| Scope     | Fields                                                             | Taken from              |
| --------- | ------------------------------------------------------------------ | ----------------------- |
| Item      | check state; text (task line without its ID, plus its other lines) | list items and mirrors  |
| Item      | position (parent item and order among siblings)                    | list items only         |
| Checklist | preamble; which items exist                                        | copies of the checklist |

- A field changed in only one place takes the new value.
- A field changed differently in two places takes the value written last. That is the editor
  change time for an open note and the file `mtime` otherwise. Within one note, the line
  edited most recently wins. If the times are equal, the file path that sorts first (by code
  point) wins, then the line higher in its note. Every device then picks the same value. When
  two occurrences in one note differ and the plugin cannot tell which was edited last, it also
  shows a Notice.
- Items added in any copy of the checklist are kept. An item removed in one copy and edited in
  another copy stays (the edit wins, so nothing is lost), whichever note syncs first. An edit in a
  mirror does not count here: it never brings a removed item back.
- The structure is merged as a tree. What each copy changed against the base (items it added,
  removed, moved or nested) is applied to the structure in the base, from the oldest copy to the
  newest, so the newest wins. When an item is removed, those of its children that stay take its
  place. An item that is added or moved under a parent that is gone goes below the nearest ancestor
  that is left. If two copies nest two items under each other, the newer copy decides which one is
  the parent. The merge never removes the last item.
- The time of a change is the newest time of the lines it is about: the lines of the item, or the
  whole list for the structure and preamble. A deleted line has no time of its own. If no line of
  an item or a list has one, the last edit in the editor counts.
- Before the result is written, depths that the merged lines no longer allow are reduced: an item is
  at most one level deeper than the list line above it. Tasks without an ID and mirrors do not
  count here, so items nested under one of them are top items for the other copies.
- A write changes only what differs, and is checked by reading the result back. If it does not read
  as intended, the note is not written. A note that changed between the read and the write is not
  written either: its own change event starts a sync that catches up.

```text
base:   - [ ] Passport ^ci-p3x7ka   - [ ] Charger ^ci-x9a0de
copy A: - [x] Passport ^ci-p3x7ka   - [ ] Charger ^ci-x9a0de
copy B: - [ ] Passport ^ci-p3x7ka   - [x] Charger ^ci-x9a0de
result: - [x] Passport ^ci-p3x7ka   - [x] Charger ^ci-x9a0de   (written to A and B)
```

### Undo

- Undo never reverts a write by sync, because that would count as a new edit and spread to the other
  copies. Writes to open notes stay out of the undo history. A note open in several panes is written
  in each of them: Obsidian copies a change in one pane to the others as an ordinary change, which
  undo there would revert.
- For about 10 ms after an edit in one pane, the other panes have an older text, until Obsidian copies
  the edit. A write in that moment is skipped in every pane, and the sync of that edit brings the
  note up to date.
- When sync has replaced text that the user typed, undoing that typing would mix both: the editor
  moves the undo step past the write, so old text can end up inside the new one or on the line next to
  it. Right after an undo or redo, the plugin repairs the lines it affected, also outside the undo
  history:
  - A line that sync rewrote, and that the user did not edit since, gets back what sync wrote. Edits
    made after the write can still be undone and redone.
  - An ID that sync added stays at the end of its line. If the undo took the line away, the ID goes
    too, so that it cannot end up on another item.
  - A line next to one that sync removed loses the pieces of the removed line that the undo put on
    it. A whole item that the undo put there gets a line of its own.
    The same goes for a line that sync added in that place.
  - Every other line stays exactly as the undo made it. So does a line that reads as the user had it
    before, and one that the repair cannot be sure about. A repair never removes an item.
- Known limit: if the user edited a line both before and after sync wrote it, an undo can mix the
  texts.
- Known limit: undo does not revert the user's own older edit of a line that sync wrote later, even if
  sync changed another part of the line.
- Known limit: undo and redo around lines that sync added or removed can leave a blank line in a list,
  which splits it (see "Checklist boundaries"), or a line that the user had removed. If the user
  removed an item and sync added it again, undo adds a second one, which is a mirror and brings back
  its old text.
- Known limit: next to a line that sync removed, pieces of that line can stay if the user had edited
  the line next to it, or on a line of their own. They can also end up on a line that sync gave an ID.
  An undo there can also join two lines without an ID, or put the end of a line on a line of its own.
- Known limit: if sync added an item right below a line, text that an undo brings back at the end of
  that line can end up on a line of its own below the item.
- Known limit: an item that sync wrote, and that the user then removes, can come back from an undo or
  redo with only part of its text.
- Known limit: after an undo in one pane, an undo in another pane of the same note may do nothing once.
- Known limit: undo in a pane still reverts the sync if that pane got the write from Obsidian, as an
  ordinary change. That happens when the pane was in Reading view during the write and then goes
  back to editing.

### Startup and bulk changes

When the index finishes on startup, and after many files change at once (another device syncs,
`git pull`), the plugin checks whether the copies and mirrors of each checklist and item
differ. If they do, it merges them by the rules above, using the stored base. If there is no
base, the newest `mtime` wins, with ties broken as above: the checklist's structure and
preamble come as a whole from the newest copy of the checklist (mirrors never count here), and
each item's check state and text come from its newest occurrence, which may be a mirror. After every merge the base is updated.

```text
base (plugin data):            - [ ] Passport ^ci-p3x7ka
copy A (this device, edited):  - [x] Passport ^ci-p3x7ka
copy B (just pulled):          - [ ] Passport ^ci-p3x7ka
result: only A changed, so both copies become [x]
```

### New items without an ID

A task line without an ID in a synced checklist is a new item. When sync runs (after the user
stops typing: 1000 ms after the last change to the note), the plugin adds
` ^ci-<new id>` to the end of that line in the note being edited, through the editor, and
writes the item to the other copies. The cursor stays before the ID, so typing goes on into the
item's text. Task lines without an ID outside a synced checklist are not touched.

Enter in the text right before the ID puts the line break behind the ID. Otherwise the ID would move
to the new line: the item would lose its identity, and the new item would replace it in the other
copies. This is only for typing: Enter in the middle of the text, pasted text and lines without an
item ID work as usual. Shift+Enter works the same way, also when it replaces a selection that ends
right before the ID, and starts a line that belongs to the item.
Obsidian gives it no user event, so a change without one also counts if it adds only a line break and
an indent there, for example by another plugin.

- Known limit: until there is text on the new line after Shift+Enter, it is a blank line, which breaks
  the copy. If the user pauses for a second there, the plugin shows a Notice. Nothing is removed from
  the other copies, and the copy syncs again as soon as the line has text.

```text
before:       - [ ] Buy| ^ci-k2d9wr
Enter:        - [ ] Buy ^ci-k2d9wr
              - [ ] |
Shift+Enter:  - [ ] Buy ^ci-k2d9wr
                    |
```

Two kinds of new items get no ID. They stay in their copy only, and a write keeps them below the
item they were under:

- An item without text. The user is still writing it, and it syncs once it has a text.
- An item that ends with a block ID of the user, such as `^todo`. A line can hold only one block ID.
  The plugin shows a Notice once.

```text
just typed:      - [ ] Adapter|
after the sync:  - [ ] Adapter| ^ci-k2d9wr
other copies:    - [ ] Adapter ^ci-k2d9wr
```

### Making a list synced

The command in #11 gives the list a `^ck-` line and each task line a `ci-` ID. If a task line in
the list already ends with a block ID that is not a `ci-` ID, the command does nothing and shows
a Notice: a line can hold only one block ID, and replacing the user's ID would break links to
it. Task lines that already have a `ci-` ID keep it and become mirrors of their item.

### Deleted copies, pasted copies and broken markers

- Deleting a whole copy or a mirror, or unsyncing a copy (#20), changes nothing in the other
  copies and mirrors. Unsyncing removes the `^ck-` line and the `ci-` IDs from that copy only.
  - The command works with the cursor on the `^ck-` line or on a line of the list, also when the
    ID is broken. Anywhere else, including a mirror outside a synced checklist and the blank line
    above the `^ck-` line, it only shows a Notice.
  - Every `^ci-` block ID at the end of a list line goes, with one space or tab before it (kept if
    the line has no other text, so `- [ ] ^ci-a` becomes `- [ ] `): invalid ones, repeated ones,
    those on lines without a checkbox and those of mirrors inside the copy. Left behind, they
    would be mirrors or diagnostics. Other block IDs and a `^ci-` in the middle of a line stay.
  - The blank line above the `^ck-` line goes too, unless a non-blank line directly follows the
    `^ck-` line: without the blank line, that line would join the list. If another
    `^ck-` line would end up one blank line below the list, the `^ck-` line is only emptied, so
    that the list does not become a copy of that checklist.
  - Known limit: an edit that has not synced yet (within about a second) does not reach the other
    copies if the copy is unsynced first.
  - Known limit: if the other copies change after unsyncing and the unsync is then undone, the
    copy comes back with old states. As with pasting an old copy, they count as changes by the
    user and sync.
- Pasting a checklist together with its `^ck-` line adds a copy. Pasting an item line with its
  ID adds a mirror. Both are synced like any other.
- A marker the parser cannot use is a diagnostic. The plugin does not write to or from the copy
  or mirror that holds it until the user fixes it, and it shows a Notice. Examples are a `^ck-`
  line that does not follow a list and a blank line, an invalid `ci-` ID, a copy that a blank line
  splits, and an item that two checklists list although neither has it in the base. The other
  copies and mirrors keep syncing with each other, and so do other checklists.
- A copy or mirror that sync skips or fails to write keeps its old content while the others move on.
  When it can sync again, that old content is not a change: the note gets the current content. Any
  other difference is a change the user made in the meantime, and it syncs. For the structure, only
  what the user changed against the remembered one counts, so an item added elsewhere is not removed
  again. This also covers a copy that is inside a code block for a while, such as below a fence the
  user has not closed yet.
- Known limits: what fell behind is not tracked for an item ID that the user removes and adds back
  later. One note holding several copies of an item or a checklist, of which only some were skipped
  or written, has a single remembered content for all of them; an item removed elsewhere can then
  come back. An item that is not in the base yet (first run, or lost plugin data) is not tracked
  either, so a copy that was broken at that time counts as changed once fixed. In a copy that is
  split, a part whose items were all removed elsewhere holds only mirrors. An edit there does not
  keep the item in the checklist when the user joins the parts.
- Removing every item of a copy by hand leaves a `^ck-` line with no list, or with a list that has no
  item with an ID: only the preamble, items without text, or mirrors of other checklists. That is a
  diagnostic: the plugin skips the copy and shows a Notice. Removing every item is never propagated,
  like deleting the copy; the other copies keep their items.
- An item can move to another checklist by cut and paste. Until it is gone from the old checklist, it
  is a mirror in the new one. As soon as it is gone, the notes that hold it sync again, and it
  becomes an item of the new one.

### Display

- Reading view: Obsidian does not render block IDs. The help pages do not say this outright,
  so check it in the E2E tests (#18).
- Live Preview: v1 adds a CodeMirror 6 decoration. On lines without the cursor it hides `ci-`
  IDs (in checklists and mirrors) and `^ck-` lines. On the cursor's line the raw text shows, so
  it can be edited.
- Source mode: no decoration. The raw text shows.
- `styles.css` alone cannot do this, because CSS cannot select text by its content.

```text
Live Preview, cursor on "Charger":
☐ Passport
☑ Charger ^ci-x9a0de
☐ Umbrella
```

## Rejected options

- **Comment markers** (`%% sync:<id> %%` above the list, `%%i:<id>%%` at the end of each item).
  They allow a name and avoid repeated block IDs in one note. The owner chose block IDs because
  they are standard Obsidian syntax, can be linked, and are already hidden in Reading view.
- **Start and end markers** around the list. The boundaries are explicit, but there are more
  lines, and a lost end marker breaks the checklist.
- **A fenced code block** rendered by the plugin. The checkboxes would no longer be Obsidian
  tasks, and other plugins (Tasks, Dataview) could not see them.
- **Frontmatter.** It holds one value per note and does not mark a place in the note.
- **Item identity by position.** It shows no markers, but when a reorder or insert in one copy
  happens together with a check in another copy, the check lands on the wrong item.
- **Item IDs unique only within a checklist, without a prefix.** A single item could then not
  be synced on its own, and a user's own block ID (such as `^todo`) could be taken for an item.
- **One-way mirrors** (the checklist overwrites the mirror). Checking an item where it is
  needed, such as in a daily note, would not count.
- **Mirrors that sync only the task line.** The owner wants the lines under the item to travel
  with it.
- **Removing mirrors, or stopping them, when the item is removed from the checklist.** The
  first deletes text in notes the user did not touch. The second leaves stale lines that look
  synced.
- **A canonical store in plugin data.** Data and notes can drift apart between devices, and
  the content is lost if the plugin is removed.
- **The newest copy replaces the whole checklist, or sync stops on any difference.** The first
  throws away edits made in the other copy. The second leaves the user to fix every
  difference by hand.
- **Mapping custom states to `[x]`.** It loses information that themes and other plugins use.
- **Giving a pasted duplicate item a new ID.** The owner wants a copied line with its ID to stay
  linked to the item.
- **A checklist name or label.** The owner did not see a need for it. The first items and the
  note are enough to pick a checklist.

## Consequences

- The block IDs show up in Obsidian's own block features. "Copy block link" on an item reuses
  its item ID, and `metadataCache` lists block IDs per file. #8 and #17 can use that to skip
  notes with no `ck-` or `ci-` ID (check the current API first).
- The index (#8) tracks items across the vault, not only checklists, because mirrors can be in
  any note.
- Known limit: when a copy holds an item and also a mirror of it, removing the item line makes the
  mirror the first occurrence of the ID in that copy, so the mirror becomes the list item and the
  item stays in the checklist, also if the line was removed in another copy. To remove the item,
  remove both lines.
- Known limit: a mirror inside a copy of another checklist becomes an item of that checklist when the
  item is removed from its own.
- Known limit: pasting or restoring an old version of a copy counts as a change by the user, and it
  reaches the other copies.
- Known limit: the Live Preview decoration does not know the base, so it also hides the `^ck-` line of
  a copy that is split.
- The Live Preview decoration is new v1 work that no existing issue covers. A command that
  inserts a mirror of one item is not planned for v1.
- #11 refuses lists whose task lines already carry the user's own block IDs.
- The parser (#7) needs to return the preamble, the lines that belong to each item, and the
  mirrors, including mirrors outside any checklist. Repeated checklist IDs in one note and
  repeated item IDs are not errors.
