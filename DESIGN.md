---
name: Travella
description: Holiday prints. The trip laid out like the photos you bring home.
colors:
  table-green: "#123d32"
  sheet-mist: "#edf0ea"
  print-paper: "#fffdf7"
  ink: "#14251f"
  ink-soft: "#46584f"
  leaf-green: "#1d6a52"
  leaf-soft: "#dcece4"
  stamp-orange: "#ff8a1f"
  stamp-orange-hover: "#ff9d45"
  stamp-ink: "#1b1206"
  tape-yellow: "#f4d35e"
  tape-soft: "#fbf0c3"
  chili: "#b83a27"
  chili-soft: "#fbe4df"
typography:
  hero:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.4rem, 6vw, 4.75rem)"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "-0.025em"
    fontVariation: "'wdth' 112"
  headline:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 5vw, 3.75rem)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.025em"
    fontVariation: "'wdth' 112"
  body:
    fontFamily: "Work Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Work Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.925rem"
    fontWeight: 600
  caption:
    fontFamily: "Caveat, cursive"
    fontSize: "1.35rem"
    fontWeight: 700
    lineHeight: 1.1
  date-stamp:
    fontFamily: "Doto, ui-monospace, monospace"
    fontSize: "1.4rem"
    fontWeight: 900
    letterSpacing: "0.04em"
rounded:
  print: "3px"
  panel: "0.6rem"
  control: "0.8rem"
  sheet: "14px"
  pill: "999px"
components:
  button-primary:
    backgroundColor: "{colors.stamp-orange}"
    textColor: "{colors.stamp-ink}"
    rounded: "{rounded.control}"
    height: "2.75rem"
    padding: "0 1.15rem"
  button-primary-hover:
    backgroundColor: "{colors.stamp-orange-hover}"
  button-quiet:
    backgroundColor: "{colors.print-paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "2.75rem"
  field:
    backgroundColor: "{colors.print-paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "2.75rem"
    padding: "0.55rem 0.85rem"
  panel:
    backgroundColor: "{colors.print-paper}"
    rounded: "{rounded.panel}"
    padding: "1.25rem"
  print:
    backgroundColor: "{colors.print-paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.print}"
    padding: "0.6rem 0.6rem 0.5rem"
  chip:
    backgroundColor: "{colors.sheet-mist}"
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.pill}"
    padding: "0.15rem 0.65rem"
---

# Design System: Travella

## Overview

**Creative North Star: "Prints on the table"**

A trip is something a group of friends lays out together, like the photos they will bring home. A bottle-green table sits behind everything. Pages are sheets of paper on it, pictures are camera prints with an orange date in the corner, and a strip of yellow tape holds one down.

The photographs carry the feeling and are shown large. Everything around them stays plain so that dates, votes and money are easy to read on a phone.

**Key Characteristics:**
- Big real photographs in white print frames.
- Wide, heavy headlines in sentence case.
- One orange action colour.
- Each traveler keeps their own colour.

## Colors

Deep green and warm white, with orange to act and yellow to mean "yes".

### Primary
- **Stamp orange** (`stamp-orange`): the main action button and the date printed on a photo. Text on it is `stamp-ink`.
- **Table green** (`table-green`): the background behind every page, and the browser theme colour.

### Secondary
- **Leaf green** (`leaf-green`): links, selected states, focus rings on paper, the trip countdown. In code it is still called `--cobalt`.
- **Tape yellow** (`tape-yellow`): the tape strip, everyone free, confirmed, and focus rings on green. In code: `--tape` and `--lemon`.

### Neutral
- **Print paper** (`print-paper`): prints, panels, fields.
- **Sheet mist** (`sheet-mist`): the page sheet and neutral chips.
- **Ink** and **soft ink**: main and secondary text.
- **Chili** (`chili`): down votes and errors only.

Traveler colours are a separate set in `src/lib/travelers.ts` and are used only to identify people.

**The Orange Acts Rule.** Orange marks the thing to press, or a date on a photograph. It is not used for text on paper, where it is too light to read.

**The Yellow Means Something Rule.** Yellow says everyone is free or something is confirmed. The tape is its only decorative use.

## Typography

**Display:** Archivo, widened. **Body:** Work Sans. **Caption:** Caveat. **Date stamp:** Doto.

### Hierarchy
- **Hero**: the home headline only.
- **Headline**: the title of each page and trip. The wordmark is the name in Archivo at 125% width, 1.6rem.
- **Body**: all reading text.
- **Label**: form labels and small controls.
- **Caption**: the handwritten line under a print, a few words.
- **Date stamp**: digits on a photograph. Decorative and hidden from screen readers.

**The Two Hands Rule.** Caveat and Doto belong to prints. Never use them for buttons, forms or anything a person needs in order to act.

## Layout

Content is centred at 72rem, with 20px side padding on phones and 32px from 640px. The header sits on the green. Every page except home is a mist sheet; from 640px it has rounded corners and a margin under it. Home puts its prints straight on the table.

Phone first, down to 320px with no sideways page scroll. On the home page the start form comes before the prints on phones, so the button is on the first screen. A row of large photos that does not fit scrolls sideways inside itself.

## Elevation & Depth

Depth says "paper lying on a table".

- **Print**: `0 18px 36px -14px rgb(0 0 0 / 0.45)`
- **Sheet**: `0 24px 60px -30px rgb(0 0 0 / 0.6)`
- **Panel**: `0 12px 26px -18px rgb(20 37 31 / 0.45)`

## Shapes

Prints have almost square corners (3px). Panels are slightly rounded, controls more so, chips are pills. On the home page the start box (16px) and its button and field (10px) are a size up. Only prints and tape are ever tilted.

## Components

### Buttons
Solid and plain, at least 2.75rem tall. Primary is orange. Quiet is paper with a hairline border. Danger is paper with chili text. Ghost is text only. Pressing moves a button 1px; disabled is half opacity.

### Fields
Paper with a clear ink border. Focus turns the border leaf green and shows an outline. Every field has a visible label.

### Panels
Paper cards for forms and lists, with a hairline border and a soft shadow.

### Navigation
The wordmark and text links in paper white on the green; the current page is underlined. On narrow phones the links take their own row.

### Print
The signature component (`src/components/Print.tsx`, `.print`): a photograph in a paper frame with an optional date stamp and handwritten caption. The trip header and the destination pictures are prints too.

### Motion
One authored moment on the home page: the three prints drop onto the table. The sample calendar fills in once. `prefers-reduced-motion` turns animation off everywhere.

## Do's and Don'ts

### Do:
- **Do** use licensed destination photographs, credited on `/credits`, and show them large.
- **Do** take colours from the tokens in `src/app/globals.css`.
- **Do** keep targets at least 44px and focus visible on both paper and green.
- **Do** label sample prices and estimates as samples.

### Don't:
- **Don't** invent testimonials, customer numbers or partner claims.
- **Don't** show a photograph for a place we do not have one of.
- **Don't** add small all-caps labels above headings.
- **Don't** tilt panels, forms or text blocks.

The app icon and favicon are a taped print on the table green, drawn by `scripts/generate-icons.mjs`.
