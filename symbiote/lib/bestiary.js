/**
 * The bestiary: find a monster, then run it.
 *
 * Two sources, deliberately different in kind. The SRD set ships inside the mod,
 * so the common case needs no network and no waiting. Open5e's full catalogue —
 * Tome of Beasts, Creature Codex and the rest, some 2,900 more — is a search
 * away but never queried unless the GM asks, because it is the only request this
 * mod makes off the machine.
 *
 * Rolling reuses the player sheet's dice path exactly: an attack stages its
 * to-hit and damage in one throw, and the result can be posted as the creature
 * so the chat reads "Goblin hits for 5" rather than coming from the GM.
 */

const Bestiary = (() => {
  let deps = {};       // { search, results, sheet, speaker, onRoll, onError }
  let current = null;  // the normalized monster on screen
  let online = false;  // is the search reaching past the bundled set?

  // Who is being run, and what has been spent. Supplied by the caller, because
  // where it lives is their business: a combatant in a saved encounter keeps its
  // spent slots between sessions, while a statblock opened out of the search is
  // a look at a monster and forgets when the panel closes.
  let ctx = null;      // { label, state: { uses, overrides }, onChange }
  let spells = null;   // resolved spells for `current`, by block then group
  let editing = null;  // the spell whose override form is open
  let filling = null;  // the spell (key) whose fill-in form is open

  function configure(d) {
    deps = d;
  }

  // Rolls and announcements from a combatant go out as its mini, when linked
  const roll = (spec, ev) => deps.onRoll({ ...spec, speakerId: ctx?.speakerId || null }, ev);
  const announce = (text) => deps.onAnnounce?.(text, ctx?.speakerId || null);

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // --- searching -----------------------------------------------------------

  async function runSearch(query) {
    try {
      const rows = online ? await Monsters.searchOnline(query) : await Monsters.searchBundled(query);
      renderResults(rows, query);
    } catch (e) {
      deps.onError?.(e.message);
    }
  }

  function setOnline(value) {
    online = value;
  }

  function renderResults(rows, query) {
    const host = deps.results;
    host.replaceChildren();

    if (!rows.length) {
      const empty = el("p", "hint");
      empty.textContent = online
        ? `Nothing in Open5e matches “${query}”.`
        : `Nothing in the bundled SRD matches “${query}”. Try Open5e for the wider catalogue.`;
      host.appendChild(empty);
      return;
    }

    for (const row of rows) {
      const line = el("div", "bestiary-result");
      const item = el("button", "bestiary-row");
      item.innerHTML =
        `<span class="bestiary-name">${escape(row.name)}</span>` +
        `<span class="sub">${escape([row.meta, row.source].filter(Boolean).join(" · "))}</span>` +
        `<span class="bestiary-cr">CR ${escape(row.cr ?? "—")}</span>`;
      item.title = "Show its stat block";
      item.onclick = () => open(row);
      line.appendChild(item);
      if (deps.onAdd) {
        const add = el("button", "btn btn-small btn-primary", "Add");
        add.title = "Add to this encounter";
        add.onclick = () => deps.onAdd(row);
        line.appendChild(add);
      }
      host.appendChild(line);
    }
  }

  async function open(row) {
    try {
      // An online result already carries its full record; a bundled one is a
      // summary and has to be looked up.
      current = row.raw ? Monsters.normalize(row.raw) : await Monsters.get(row.slug);
      if (!current) throw new Error("That monster could not be loaded.");
      // Searched for rather than run: no encounter owns it, so what it spends is
      // forgotten and what it is told to change isn't saved.
      ctx = deps.scratchContext?.(current) || null;
      await resolveSpells();
      renderSheet();
      deps.onPreview?.(current, row);
    } catch (e) {
      deps.onError?.(e.message);
    }
  }

  // --- spells --------------------------------------------------------------
  //
  // A statblock's spells arrive as a paragraph of names. Monsters.parse turns
  // that into groups; this resolves each name against the bundled spell list, so
  // the fireball a GM has to throw arrives as 8d6 fire against DC 14 rather than
  // as the word "fireball".

  const uses = () => (ctx?.state ? (ctx.state.uses ||= {}) : {});
  const overrides = () => (ctx?.state ? (ctx.state.overrides ||= {}) : {});

  // Spells the GM added to this monster, by name, kept with its other changes
  const addedSpells = () => (ctx?.state ? (overrides()["@added"] ||= []) : []);

  /**
   * The statblock's spellcasting, plus a block for any spells added here. The
   * added block borrows the first block's DC and attack bonus; a monster with
   * no spellcasting at all gets none, and the spell's ✎ form sets them.
   */
  function castingBlocks(m = current) {
    const base = m?.spellcasting || [];
    const list = m === current ? addedSpells() : [];
    if (!list.length) return base;
    const first = base[0] || {};
    return [...base, {
      name: "Added spells",
      added: true,
      ability: first.ability || null,
      saveDc: first.saveDc ?? null,
      toHit: first.toHit ?? null,
      casterLevel: first.casterLevel || null,
      groups: [{ label: "Added here, at will", spells: list.map((name) => ({ name })) }],
    }];
  }

  /** Add a spell to this monster by name; one the SRD doesn't have opens its fill-in form. */
  async function addSpell(name) {
    const clean = String(name || "").trim();
    if (!clean || !ctx?.state) return;
    const key = Spells.spellKey(clean);
    const has = castingBlocks().some((b) => b.groups.some((g) => g.spells.some((r) => Spells.spellKey(r.name) === key)));
    if (has) return deps.onError?.(`${current.name} already has ${clean}.`);
    addedSpells().push(clean);
    ctx.onChange?.();
    await resolveSpells();
    if (!Spells.lookup(clean)) filling = key;
    renderSheet();
  }

  function removeSpell(spell) {
    const list = addedSpells();
    const i = list.findIndex((n) => Spells.spellKey(n) === spell.key);
    if (i === -1) return;
    list.splice(i, 1);
    ctx?.onChange?.();
    resolveAll();
    renderSheet();
  }

  /** Spent-count key. Slots belong to a level; innate uses to one spell. */
  const useKey = (blockIndex, group, spell) =>
    `${blockIndex}:${group.id}${group.usesEach ? `:${spell.key}` : ""}`;

  /**
   * Look every spell up, once per statblock.
   *
   * Resolution is async only because the spell list is loaded on demand, so it
   * happens before the render rather than inside it — a statblock that drew
   * itself twice, once without spells, would flicker on every monster.
   */
  async function resolveSpells() {
    spells = null;
    editing = null;
    if (!castingBlocks().length) return;

    try {
      await Spells.loadBundled();
    } catch (e) {
      deps.onError?.(e.message);
      return; // the printed trait is still on screen; that is the fallback
    }

    resolveAll();
  }

  /**
   * Dress every name in the statblock's numbers and the GM's changes.
   *
   * The spellcasting ability is named in words ("Charisma"), and the monster's
   * own score for it is what a healing spell adds — so it's read back off the
   * statblock rather than inferred from the save DC, which can't be split into
   * a proficiency bonus and a modifier.
   */
  function resolveAll() {
    const abilityMod = (block) =>
      current.abilities[String(block.ability || "").slice(0, 3).toLowerCase()]?.mod ?? 0;

    spells = castingBlocks().map((block) =>
      block.groups.map((group) =>
        group.spells.map((ref) =>
          Spells.monsterSpell(ref, block, {
            // Cantrips scale on the caster level the statblock states; innate
            // casters state none, and their spells don't scale anyway.
            casterLevel: block.casterLevel || 1,
            abilityMod: abilityMod(block),
            override: overrides()[Spells.spellKey(ref.name)] || {},
          })
        )
      )
    );
  }

  /** Record a change to a spell, re-resolve against it, and redraw. */
  function applyOverride(spell, patch) {
    const store = overrides();
    const next = { ...(store[spell.key] || {}), ...patch };
    for (const [k, v] of Object.entries(next)) if (v == null || v === "") delete next[k];

    if (Object.keys(next).length) store[spell.key] = next;
    else delete store[spell.key];

    ctx?.onChange?.();
    resolveAll();
    renderSheet();
  }

  function spend(blockIndex, group, spell, delta) {
    const key = useKey(blockIndex, group, spell);
    const cap = group.usesEach ?? group.slots;
    const spent = uses()[key] || 0;
    const next = Math.max(0, Math.min(cap ?? Infinity, spent + delta));
    if (next === spent) return false;

    uses()[key] = next;
    ctx?.onChange?.();
    return true;
  }

  /** The pips that show what's left of a level's slots, or a spell's uses. */
  function usePips(spent, total, onSpend, onGiveBack) {
    const wrap = el("span", "spell-pips");
    for (let i = 0; i < total; i += 1) {
      const pip = el("button", `spell-pip${i < total - spent ? "" : " is-spent"}`);
      pip.type = "button";
      pip.title = "Click to spend, right-click to give one back";
      pip.setAttribute("aria-label", `${total - spent} of ${total} left`);
      pip.onclick = onSpend;
      pip.oncontextmenu = (ev) => {
        ev.preventDefault();
        onGiveBack();
      };
      wrap.appendChild(pip);
    }
    return wrap;
  }

  /**
   * The form for changing a spell on this particular monster.
   *
   * A statblock is a starting point as often as it is a rule — the fire cultist
   * whose fireball has to come out cold, the boss who hits harder than the page
   * says. Every field states what it would be if left alone, so clearing one is
   * the way back rather than a separate undo per field.
   */
  function overrideForm(spell, block) {
    const form = el("form", "spell-edit");

    const field = (label, name, value, placeholder, type = "text") => {
      const wrap = el("label", "spell-edit-field");
      wrap.appendChild(el("span", "spell-edit-label", label));
      const input = document.createElement("input");
      input.type = type;
      input.name = name;
      input.value = value ?? "";
      input.placeholder = placeholder == null ? "—" : String(placeholder);
      input.className = "spell-edit-input";
      wrap.appendChild(input);
      return wrap;
    };

    const base = spell.override;
    form.append(
      field("Name", "name", base.name, spell.baseName || spell.name),
      field("Dice", "dice", base.dice, spell.dice),
      field("Damage type", "damageType", base.damageType, spell.damageType),
      field("Save DC", "saveDc", base.saveDc, block.saveDc, "number"),
      field("To hit", "toHit", base.toHit, block.toHit, "number")
    );

    const row = el("div", "spell-edit-buttons");
    const save = el("button", "btn btn-small btn-primary", "Apply");
    save.type = "submit";
    row.appendChild(save);

    const reset = el("button", "btn btn-small btn-ghost", "Reset");
    reset.type = "button";
    reset.disabled = !spell.edited;
    reset.title = "Put this spell back the way the statblock prints it";
    reset.onclick = () => {
      editing = null;
      applyOverride(spell, { name: null, dice: null, damageType: null, saveDc: null, toHit: null });
    };
    row.appendChild(reset);

    const cancel = el("button", "btn btn-small btn-ghost", "Cancel");
    cancel.type = "button";
    cancel.onclick = () => {
      editing = null;
      renderSheet();
    };
    row.appendChild(cancel);
    form.appendChild(row);

    if (!ctx?.persists) {
      form.appendChild(
        el("p", "hint", "This monster isn't in an encounter, so changes last until the panel closes.")
      );
    }

    form.onsubmit = (ev) => {
      ev.preventDefault();
      const data = new FormData(form);
      const number = (v) => (String(v).trim() === "" ? null : Number(v));
      editing = null;
      applyOverride(spell, {
        name: String(data.get("name")).trim() || null,
        dice: String(data.get("dice")).trim() || null,
        damageType: String(data.get("damageType")).trim() || null,
        saveDc: number(data.get("saveDc")),
        toHit: number(data.get("toHit")),
      });
    };

    return form;
  }

  function spellElement(monster, block, blockIndex, group, rawSpell) {
    // A renamed spell (the cultist's Frostball) keeps its record underneath
    const spell = rawSpell.override?.name
      ? { ...rawSpell, baseName: rawSpell.name, name: rawSpell.override.name }
      : rawSpell;
    const wrap = el("div", `monster-spell${spell.edited ? " is-edited" : ""}`);

    const head = el("div", "monster-spell-head");
    const name = el("button", "monster-spell-name");
    const tags = [
      spell.dice ? `${spell.dice}${spell.damageType ? ` ${spell.damageType}` : ""}` : null,
      spell.concentration ? "conc." : null,
      spell.note,
      spell.edited ? "edited" : null,
      spell.found ? (spell.custom ? "filled in" : null) : "not in the bundled list",
    ].filter(Boolean);
    name.innerHTML =
      `<span class="monster-spell-title">${escape(spell.name)}</span>` +
      (tags.length ? `<span class="sub">${escape(tags.join(" · "))}</span>` : "");
    name.title = "Show what this spell does";

    const body = el("div", "monster-spell-body hidden");
    name.onclick = () => body.classList.toggle("hidden");
    head.appendChild(name);
    wrap.appendChild(head);

    const buttons = el("div", "bestiary-action-buttons");
    const label = `${who(monster)}: ${spell.name}`;

    if (spell.requiresAttackRoll && spell.toHit != null) {
      const b = el("button", "btn btn-small btn-primary", `Attack ${Monsters.signed(spell.toHit)}`);
      b.onclick = (ev) =>
        roll({ name: label, roll: `d20${Monsters.signed(spell.toHit)}`, damage: spell.dice, damageType: spell.damageType || null, kind: "attack" }, ev);
      buttons.appendChild(b);
    }

    if (spell.requiresSavingThrow && spell.saveDc != null) {
      buttons.appendChild(el("span", "hint", `DC ${spell.saveDc}${spell.saveAbility ? ` ${spell.saveAbility}` : ""}`));
    }

    if (spell.dice && !spell.requiresAttackRoll) {
      const b = el("button", "btn btn-small", `${spell.heals ? "Heal" : "Damage"} ${spell.dice}`);
      b.onclick = (ev) =>
        roll(
          {
            name: label,
            damage: spell.dice,
            // The type goes on the dice group as "[cold]", so not in the name too
            damageName: spell.heals || !spell.damageType ? `${spell.name}${spell.damageType ? ` ${spell.damageType}` : ""}` : spell.name,
            damageType: spell.heals ? null : spell.damageType || null,
            kind: spell.heals ? "healing" : "damage",
          },
          ev
        );
      buttons.appendChild(b);
    }

    // What it costs to cast, and the button that spends it. Cantrips and at-will
    // spells cost nothing, so they only announce.
    const cap = group.usesEach ?? group.slots;
    const spent = uses()[useKey(blockIndex, group, spell)] || 0;
    const left = cap == null ? null : cap - spent;

    const cast = el("button", "btn btn-small btn-ghost", cap == null ? "Cast" : `Cast (${left} left)`);
    cast.disabled = left === 0;
    cast.title = cap == null ? "Announce the cast" : "Spend one and announce the cast";
    cast.onclick = () => {
      if (cap != null && !spend(blockIndex, group, spell, 1)) return;
      announce(`${who(monster)} casts ${spell.name}`);
      renderSheet();
    };
    buttons.appendChild(cast);

    // Per-spell uses live on the spell's own row; slots belong to the level and
    // are drawn once on the group heading instead.
    if (group.usesEach) {
      buttons.appendChild(
        usePips(spent, group.usesEach,
          () => { if (spend(blockIndex, group, spell, 1)) renderSheet(); },
          () => { if (spend(blockIndex, group, spell, -1)) renderSheet(); })
      );
    }

    // Not in the bundled SRD: fill it in once, by hand or by pasting its text
    if (!spell.found || spell.custom) {
      const fill = el("button", `btn btn-small ${spell.found ? "btn-ghost" : "btn-primary"}`, spell.found ? "Details" : "Fill in");
      fill.title = spell.found ? "Edit this hand-filled spell's details" : "Type or paste this spell's details once; then it casts like any other";
      fill.onclick = () => {
        filling = filling === spell.key ? null : spell.key;
        renderSheet();
      };
      buttons.appendChild(fill);
    }

    if (block.added) {
      const rm = el("button", "btn btn-small btn-ghost", "Remove");
      rm.title = "Take this added spell off the monster";
      rm.onclick = () => removeSpell(spell);
      buttons.appendChild(rm);
    }

    const edit = el("button", "btn btn-small btn-ghost", "✎");
    edit.title = "Change this spell for this monster";
    edit.onclick = () => {
      editing = editing === spell.key ? null : spell.key;
      renderSheet();
    };
    buttons.appendChild(edit);

    wrap.appendChild(buttons);
    if (editing === spell.key) wrap.appendChild(overrideForm(spell, block));
    if (filling === spell.key && deps.spellForm) {
      const small = new Set(["of", "the", "and", "a", "an", "to", "in", "on", "from", "with", "for", "or"]);
      const title = String(spell.baseName || spell.name).toLowerCase().split(" ")
        .map((w, i) => (i > 0 && small.has(w) ? w : w.replace(/^[a-z]/, (c) => c.toUpperCase()))).join(" ");
      wrap.appendChild(deps.spellForm(title, spell.custom ? Spells.lookup(spell.key) : null, () => {
        filling = null;
        renderSheet();
      }));
    }

    const lines = [
      spell.level != null ? (spell.level === 0 ? "Cantrip" : `Level ${spell.level}`) : null,
      spell.school,
      spell.castingTime,
      spell.range,
      spell.duration,
      spell.components,
    ].filter(Boolean);
    if (lines.length) body.appendChild(el("p", "bestiary-lines", lines.join(" · ")));
    body.appendChild(
      el("p", "bestiary-desc", spell.found ? spell.description : "Not in the bundled spell list. Fill it in to cast it from here.")
    );
    wrap.appendChild(body);

    return wrap;
  }

  /** A name box (with the SRD and filled-in spells as suggestions) and an Add button. */
  function addSpellRow(monster, hasSpells) {
    const row = el("div", "spell-add-row");
    if (!hasSpells) row.appendChild(el("h3", "bestiary-heading", "Spells"));
    const input = document.createElement("input");
    input.type = "text";
    input.className = "spell-add-input";
    input.placeholder = "Add a spell by name";
    input.setAttribute("list", "spell-names");
    input.setAttribute("aria-label", `Add a spell to ${monster.name}`);
    deps.spellNames?.();
    const add = el("button", "btn btn-small btn-ghost", "Add spell");
    add.title = "From the bundled SRD, a spell you filled in, or a new one you fill in now";
    const go = () => addSpell(input.value);
    add.onclick = go;
    input.onkeydown = (ev) => { if (ev.key === "Enter") go(); };
    const line = el("div", "spell-add-line");
    line.append(input, add);
    row.appendChild(line);
    return row;
  }

  function spellcastingSection(monster, host) {
    const blocks = castingBlocks(monster);

    blocks.forEach((block, blockIndex) => {
      host.appendChild(el("h3", "bestiary-heading", block.name));

      const facts = [
        block.ability,
        block.saveDc != null ? `spell save DC ${block.saveDc}` : null,
        block.toHit != null ? `${Monsters.signed(block.toHit)} to hit` : null,
        block.casterLevel ? `${block.casterLevel}th-level caster` : null,
      ].filter(Boolean);
      if (facts.length) host.appendChild(el("p", "bestiary-lines", facts.join(" · ")));

      // Resolution failed or hasn't happened: the statblock's own words are a
      // complete answer, just a slower one, so show those rather than nothing.
      if (!spells) {
        host.appendChild(el("p", "bestiary-desc", block.desc));
        return;
      }

      block.groups.forEach((group, groupIndex) => {
        const heading = el("div", "spell-group");
        heading.appendChild(el("span", "spell-group-label", group.label));

        if (group.slots) {
          const spent = uses()[useKey(blockIndex, group, {})] || 0;
          heading.appendChild(
            usePips(spent, group.slots,
              () => { if (spend(blockIndex, group, {}, 1)) renderSheet(); },
              () => { if (spend(blockIndex, group, {}, -1)) renderSheet(); })
          );
        }
        host.appendChild(heading);

        for (const spell of spells[blockIndex][groupIndex]) {
          host.appendChild(spellElement(monster, block, blockIndex, group, spell));
        }
      });
    });

    if (ctx?.state) host.appendChild(addSpellRow(monster, blocks.length));
    if (!blocks.length) return;

    const note = el("p", "hint",
      ctx?.persists
        ? `Spent slots and spell changes are kept on ${ctx.label}.`
        : "Open this monster from an encounter to keep its spent slots and any changes.");
    host.appendChild(note);
  }

  // --- the sheet -----------------------------------------------------------

  function statRow(monster) {
    const row = el("div", "bestiary-stats");
    const add = (label, value) => {
      const box = el("div", "vital");
      box.append(el("span", "vital-label", label), el("span", "vital-value", value));
      row.appendChild(box);
    };
    add("AC", String(monster.ac ?? "—"));
    add(ctx?.hp ? "Max HP" : "HP", String(ctx?.hp ? ctx.hp.max ?? "—" : monster.hp ?? "—"));
    add("CR", String(monster.cr ?? "—"));
    return row;
  }

  /**
   * This combatant's maximum hit points: the printed average, the most its hit
   * dice allow, a fresh roll, or any number. Damage already taken carries over.
   */
  function hpControls(monster) {
    if (!ctx?.hp) return null;
    const o = Monsters.hpOptions(monster);
    const box = el("div", "monster-hp-pick");
    box.appendChild(el("span", "spell-edit-label", `Max HP${o.formula ? ` (${o.formula})` : ""}`));
    const opt = (label, value, title) => {
      const b = el("button", `chip${ctx.hp.max === value ? " is-on" : ""}`, label);
      b.title = title;
      b.onclick = () => ctx.hp.set(typeof value === "function" ? value() : value);
      box.appendChild(b);
    };
    opt(`Avg ${o.average ?? "—"}`, o.average, "The printed average");
    if (o.formula) {
      opt(`Max ${o.max}`, o.max, "Every hit die at its highest");
      opt("Roll", o.roll, `Roll ${o.formula}`);
    }
    const custom = document.createElement("input");
    custom.type = "number";
    custom.min = "1";
    custom.className = "monster-ac-input";
    custom.placeholder = "any";
    custom.title = "Any maximum; Enter to set";
    custom.onkeydown = (ev) => {
      if (ev.key === "Enter" && Number(custom.value) > 0) ctx.hp.set(Math.round(Number(custom.value)));
    };
    box.appendChild(custom);
    return box;
  }

  // --- changing an action for this fight ------------------------------------
  //
  // Same idea as a spell's changes: a scimitar that bites with cold, a bite
  // that hits harder. Kept with the encounter's spell changes under
  // "action:<name>", so they apply to every one of this monster in the fight.

  let editingAction = null;
  const actionKey = (action) => `action:${action.name}`;

  /** An action with this fight's changes laid over it. */
  function effectiveAction(action) {
    const o = overrides()[actionKey(action)];
    if (!o) return action;
    const toHit = o.toHit ?? action.toHit;
    return {
      ...action,
      name: o.name || action.name,
      baseName: action.name,
      toHit,
      roll: o.toHit != null ? `d20${Monsters.signed(toHit)}` : action.roll,
      damage: o.damage || action.damage,
      damageType: o.damageType || action.damageType,
      saveDc: o.saveDc ?? action.saveDc,
      edited: true,
    };
  }

  function actionForm(base, shown) {
    const form = el("form", "spell-edit");
    const o = overrides()[actionKey(base)] || {};
    const field = (label, name, value, placeholder, type = "text") => {
      const wrap = el("label", "spell-edit-field");
      wrap.appendChild(el("span", "spell-edit-label", label));
      const input = document.createElement("input");
      input.type = type;
      input.name = name;
      input.value = value ?? "";
      input.placeholder = placeholder == null ? "—" : String(placeholder);
      input.className = "spell-edit-input";
      wrap.appendChild(input);
      return wrap;
    };
    form.appendChild(field("Name", "name", o.name, base.name));
    if (base.kind === "attack") form.appendChild(field("To hit", "toHit", o.toHit, base.toHit, "number"));
    if (base.kind === "save") form.appendChild(field("Save DC", "saveDc", o.saveDc, base.saveDc, "number"));
    if (base.damage) {
      form.appendChild(field("Damage", "damage", o.damage, base.damage));
      form.appendChild(field("Damage type", "damageType", o.damageType, base.damageType));
    }
    const row = el("div", "spell-edit-buttons");
    const save = el("button", "btn btn-small btn-primary", "Apply");
    save.type = "submit";
    const reset = el("button", "btn btn-small btn-ghost", "Reset");
    reset.type = "button";
    reset.disabled = !shown.edited;
    reset.title = "Put it back the way the stat block prints it";
    reset.onclick = () => {
      editingAction = null;
      delete overrides()[actionKey(base)];
      ctx?.onChange?.();
      renderSheet();
    };
    const cancel = el("button", "btn btn-small btn-ghost", "Cancel");
    cancel.type = "button";
    cancel.onclick = () => {
      editingAction = null;
      renderSheet();
    };
    row.append(save, reset, cancel);
    form.appendChild(row);
    if (!ctx?.persists) form.appendChild(el("p", "hint", "This monster isn't in an encounter, so changes last until the panel closes."));
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const data = new FormData(form);
      const text = (k) => (data.has(k) ? String(data.get(k)).trim() || null : null);
      const num = (k) => (data.has(k) && String(data.get(k)).trim() !== "" ? Number(data.get(k)) : null);
      const next = { name: text("name"), toHit: num("toHit"), saveDc: num("saveDc"), damage: text("damage"), damageType: text("damageType")?.toLowerCase() || null };
      for (const k of Object.keys(next)) if (next[k] == null) delete next[k];
      if (Object.keys(next).length) overrides()[actionKey(base)] = next;
      else delete overrides()[actionKey(base)];
      editingAction = null;
      ctx?.onChange?.();
      renderSheet();
    };
    return form;
  }

  /** The name rolls go out under: the combatant's label when it has one. */
  const who = (monster) => ctx?.label || monster.name;

  function abilityRow(monster) {
    const row = el("div", "bestiary-abilities");
    for (const ab of Object.values(monster.abilities)) {
      const box = el("button", "ability-chip");
      box.innerHTML =
        `<span class="ability-name">${escape(ab.name.slice(0, 3).toUpperCase())}</span>` +
        `<span class="ability-score">${ab.score}</span>` +
        `<span class="ability-save">save ${Monsters.signed(ab.save)}${ab.saveProficient ? "●" : ""}</span>`;
      box.title = `Roll a ${ab.name} saving throw`;
      box.onclick = (ev) =>
        roll({ name: `${who(monster)}: ${ab.name} save`, roll: `d20${Monsters.signed(ab.save)}`, kind: "save" }, ev);
      row.appendChild(box);
    }
    return row;
  }

  function actionElement(monster, base) {
    const action = effectiveAction(base);
    const wrap = el("div", `bestiary-action${action.edited ? " is-edited" : ""}`);

    const head = el("div", "bestiary-action-head");
    const name = el("span", "bestiary-action-name", action.name);
    head.appendChild(name);
    if (action.edited) head.appendChild(el("span", "tag", "edited"));
    if (action.category !== "action") head.appendChild(el("span", "tag", action.category));
    wrap.appendChild(head);

    const buttons = el("div", "bestiary-action-buttons");

    if (action.kind === "attack") {
      const b = el("button", "btn btn-small btn-primary", `Attack ${Monsters.signed(action.toHit)}`);
      b.onclick = (ev) =>
        roll(
          {
            name: `${who(monster)}: ${action.name}`,
            roll: action.roll,
            damage: action.damage,
            damageType: action.damageType,
            kind: "attack",
          },
          ev
        );
      buttons.appendChild(b);
      if (action.flat != null) buttons.appendChild(el("span", "hint", `${action.flat} damage, no roll`));
    }

    if (action.kind === "save") {
      const ask = el("button", "btn btn-small btn-primary", `Request ${String(action.saveAbility || "").slice(0, 3).toUpperCase()} saves (DC ${action.saveDc})`);
      ask.title = "Ask the lassoed (or targeted) creatures for this save; players never see the DC";
      ask.onclick = () =>
        deps.onRequestSave?.({
          name: `${who(monster)}: ${action.name}`,
          ability: action.saveAbility,
          dc: action.saveDc,
          damage: action.damage,
          damageType: action.damageType,
          half: /half as much damage|half damage/i.test(action.desc || ""),
        });
      buttons.appendChild(ask);
    }

    if (action.damage && action.kind !== "attack") {
      const b = el("button", "btn btn-small", `Damage ${action.damage}`);
      b.onclick = (ev) =>
        roll(
          { name: `${who(monster)}: ${action.name}`, damage: action.damage, damageName: `${action.name} damage`, damageType: action.damageType, kind: "damage" },
          ev
        );
      buttons.appendChild(b);
    }

    if (action.kind === "attack" || action.kind === "save" || action.damage) {
      const edit = el("button", "btn btn-small btn-ghost", "✎");
      edit.title = "Change this for this fight: name, to hit, damage, damage type";
      edit.onclick = () => {
        editingAction = editingAction === base.name ? null : base.name;
        renderSheet();
      };
      buttons.appendChild(edit);
    }
    if (action.kind === "attack" || action.damage) {
      const tag = [action.damage, action.damageType].filter(Boolean).join(" ");
      if (tag) buttons.appendChild(el("span", "hint", tag));
    }

    if (buttons.childElementCount) wrap.appendChild(buttons);
    if (editingAction === base.name) wrap.appendChild(actionForm(base, action));
    if (action.desc) wrap.appendChild(el("p", "bestiary-desc", action.desc));
    return wrap;
  }

  function renderSheet() {
    const host = deps.sheet;
    host.replaceChildren();
    deps.onShow?.(current);
    if (!current) return;

    const m = current;
    host.appendChild(el("h2", "bestiary-title", ctx?.label && ctx.label !== m.name ? `${ctx.label} (${m.name})` : m.name));
    host.appendChild(el("p", "bestiary-meta", [m.meta, m.acNote].filter(Boolean).join(" · ")));
    // Who its attacks go at (the GM's target), from this monster's mini
    if (deps.targetBar) host.appendChild(deps.targetBar(ctx?.speakerId || null));
    host.appendChild(statRow(m));
    const hpPick = hpControls(m);
    if (hpPick) host.appendChild(hpPick);

    const lines = [
      m.hitDice ? `Hit dice ${m.hitDice}` : null,
      m.speed ? `Speed ${m.speed}` : null,
      m.senses,
      m.languages ? `Languages ${m.languages}` : null,
      m.skills.length ? `Skills ${m.skills.map((s) => `${s.name} ${Monsters.signed(s.value)}`).join(", ")}` : null,
      m.defenses.resistant ? `Resistant to ${m.defenses.resistant}` : null,
      m.defenses.immune ? `Immune to ${m.defenses.immune}` : null,
      m.defenses.vulnerable ? `Vulnerable to ${m.defenses.vulnerable}` : null,
      m.defenses.conditionImmune ? `Immune to the ${m.defenses.conditionImmune} conditions` : null,
    ].filter(Boolean);
    if (lines.length) host.appendChild(el("p", "bestiary-lines", lines.join(" · ")));

    host.appendChild(abilityRow(m));

    if (m.skills.length) {
      const skills = el("div", "bestiary-action-buttons");
      for (const s of m.skills) {
        const b = el("button", "btn btn-small", `${s.name} ${Monsters.signed(s.value)}`);
        b.onclick = (ev) =>
          roll({ name: `${who(m)}: ${s.name}`, roll: `d20${Monsters.signed(s.value)}`, kind: "check" }, ev);
        skills.appendChild(b);
      }
      host.appendChild(skills);
    }

    // A parsed spellcasting trait is rendered as spells below rather than twice:
    // once as a paragraph here and once as something castable further down.
    const parsedTraits = new Set((m.spellcasting || []).map((b) => b.name));
    const sections = [
      ["Traits", m.traits.filter((t) => !parsedTraits.has(t.name))],
      ["Actions", m.actions],
    ];
    for (const [heading, list] of sections) {
      if (!list.length) continue;
      host.appendChild(el("h3", "bestiary-heading", heading));
      for (const action of list) host.appendChild(actionElement(m, action));
    }

    spellcastingSection(m, host);

    if (m.legendaryNote) host.appendChild(el("p", "bestiary-desc", m.legendaryNote));
    if (m.source) {
      const credit = el("p", "hint", `${m.source}`);
      if (m.license) credit.title = m.license;
      host.appendChild(credit);
    }
  }

  const escape = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /**
   * Render a statblock we already hold, rather than one just searched for.
   *
   * `context` is who is being run — the combatant whose spent slots and spell
   * changes these are. Without one the statblock still casts; it just doesn't
   * remember.
   */
  /** Redraw after a filled-in spell changed: resolve the spells again. */
  async function refresh() {
    if (!current) return;
    filling = null;
    await resolveSpells();
    renderSheet();
  }

  async function show(monster, context = null) {
    current = monster;
    ctx = context;
    editingAction = null;
    await resolveSpells();
    renderSheet();
  }

  return { configure, runSearch, setOnline, renderSheet, show, refresh, effectiveAction, get current() { return current; }, get context() { return ctx; } };
})();

if (typeof window !== "undefined") window.Bestiary = Bestiary;
