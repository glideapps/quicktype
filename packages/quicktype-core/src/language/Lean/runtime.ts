// The Lean code that the generated conversions and proofs build on. Types only
// get the parts they need. Functions that go into a value pass on a proof that
// what they pass is smaller, which is how Lean knows that recursive types end.

export const base = `variable {α β : Type}

theorem bind_ok {e : Except String α} {f : α → Except String β} {r : Except String β} {a : α}
    (h : e = .ok a) (h' : f a = r) : (e >>= f) = r := by subst h; exact h'

theorem map_ok {e : Except String α} {a : α} (f : α → β) (h : e = .ok a) : f <$> e = .ok (f a) := by
  subst h; rfl`;

export const distinct = `/-- A number for each string, because Lean compares numbers much faster in proofs. -/
def code (s : String) : Nat :=
  s.toByteArray.data.toList.foldl (fun n b => n * 256 + b.toNat) 1

def distinctCodes : List Nat → Bool
  | [] => true
  | n :: rest => rest.all (fun m => !Nat.beq n m) && distinctCodes rest

/-- Whether no two keys are the same. -/
def distinct (keys : List String) : Bool := distinctCodes (keys.map code)`;

export const enums = `/-- Reads one of several strings. -/
def choose (names : List (String × α)) : Json → Except String α
  | .str s => match names.find? (·.1 == s) with
    | some (_, a) => .ok a
    | none => .error s!"unexpected value \\"{s}\\""
  | _ => .error "expected a string"

theorem find?_name {names : List (String × α)} {k : String} {a : α}
    (h : distinct (names.map (·.1)) = true) (i : Nat) (hi : names[i]? = some (k, a)) :
    names.find? (·.1 == k) = some (k, a) := by
  induction names generalizing i with
  | nil => cases hi
  | cons name rest ih =>
    simp only [distinct, List.map, distinctCodes, Bool.and_eq_true, List.all_eq_true] at h
    cases i with
    | zero => cases hi; simp
    | succ i =>
      have hi : rest[i]? = some (k, a) := hi
      have hk : name.1 ≠ k := fun e => by
        have := h.1 (code k) (List.mem_map_of_mem (List.mem_map_of_mem (f := (·.1)) (List.mem_of_getElem? hi)))
        simp [e] at this
      simp [List.find?, beq_eq_false_iff_ne.mpr hk, ih h.2 i hi]

/-- To find a name by its position. That's fast, also with hundreds of names. -/
theorem choose_name {names : List (String × α)} {k : String} {a : α}
    (h : distinct (names.map (·.1)) = true) (i : Nat) (hi : names[i]? = some (k, a)) :
    choose names (.str k) = .ok a := by
  simp only [choose, find?_name h i hi]`;

export const objects = `/-- The value of a property, if the object has it. -/
def field? : Json → String → Option Json
  | .obj m, k => m[k]?
  | _, _ => none

theorem impl_sizeOf (t : Impl String fun _ => Json) (k : String) (c : Json)
    (h : Impl.Const.get? t k = some c) : sizeOf c < sizeOf t := by
  induction t with
  | leaf => simp [Impl.Const.get?] at h
  | inner n k' v l r ihl ihr =>
    simp only [Impl.Const.get?] at h
    split at h
    · have := ihl h; simp; omega
    · have := ihr h; simp; omega
    · cases h; simp; omega

theorem field?_sizeOf {j c : Json} {k : String} (h : field? j k = some c) : sizeOf c < sizeOf j := by
  match j with
  | .obj ⟨⟨t⟩⟩ => have := impl_sizeOf t k c h; simp; omega

/-- Builds an object, leaving out the keys without a value. -/
def object (fields : List (String × Option Json)) : Json :=
  .obj (fields.foldr (fun (k, v) m => match v with | some j => m.insert k j | none => m) ∅)

/-- Which value a property gets from \`object\`. -/
def find : List (String × Option Json) → String → Option Json
  | [], _ => none
  | (k', v) :: rest, k => if k' = k then v.or (find rest k) else find rest k

theorem wf_object (fields : List (String × Option Json)) :
    (fields.foldr (fun (k, v) m => match v with | some j => m.insert k j | none => m)
      (∅ : Std.TreeMap.Raw String Json)).WF := by
  induction fields with
  | nil => exact Std.TreeMap.Raw.WF.emptyc
  | cons kv rest ih =>
    match kv with
    | (_, none) => exact ih
    | (_, some _) => exact ih.insert

theorem field?_object (fields : List (String × Option Json)) (k : String) :
    field? (object fields) k = find fields k := by
  induction fields with
  | nil => exact Std.TreeMap.Raw.getElem?_emptyc
  | cons kv rest ih =>
    obtain ⟨k', _ | j⟩ := kv
    · simpa [find, object, field?] using ih
    · have := Std.TreeMap.Raw.getElem?_insert (wf_object rest) (a := k) (k := k') (v := j)
      simp only [object, field?, List.foldr, find] at *
      rw [this]; simp only [Std.compare_eq_iff_eq]; split <;> simp_all

theorem object_notNull (fields : List (String × Option Json)) : object fields ≠ .null := nofun

theorem find_none {fields : List (String × Option Json)} {k : String}
    (h : ∀ kv ∈ fields, kv.1 ≠ k) : find fields k = none := by
  induction fields with
  | nil => rfl
  | cons kv rest ih => simp_all [find]

/-- To find a property by its position. That's fast, also with hundreds of properties. -/
theorem find_field {fields : List (String × Option Json)} {k : String} {v : Option Json}
    (h : distinct (fields.map (·.1)) = true) (i : Nat) (hi : fields[i]? = some (k, v)) :
    find fields k = v := by
  induction fields generalizing i with
  | nil => cases hi
  | cons kv rest ih =>
    simp only [distinct, List.map, distinctCodes, Bool.and_eq_true, List.all_eq_true] at h
    cases i with
    | zero =>
      cases hi
      have : find rest k = none := find_none fun kv hkv e => by
        have := h.1 (code kv.1) (List.mem_map_of_mem (List.mem_map_of_mem hkv))
        simp [e] at this
      simp [find, this]
    | succ i =>
      have hi : rest[i]? = some (k, v) := hi
      have hk : kv.1 ≠ k := fun e => by
        have := h.1 (code k) (List.mem_map_of_mem (List.mem_map_of_mem (f := (·.1)) (List.mem_of_getElem? hi)))
        simp [e] at this
      simp [find, hk, ih h.2 i hi]

/-- Fails for anything but an object. -/
def expectObject : Json → Except String Unit
  | .obj _ => .ok ()
  | _ => .error "expected an object"`;

export const required = `/-- Reads a property that must be there. The proof lets recursive types show that they end. -/
def required (j : Json) (k : String) (f : (c : Json) → sizeOf c < sizeOf j → Except String α) :
    Except String α :=
  match h : field? j k with
  | some c => f c (field?_sizeOf h)
  | none => .error s!"missing property \\"{k}\\""

theorem required_object {fields : List (String × Option Json)} {k : String} {c : Json} {v : α}
    {f : (c : Json) → sizeOf c < sizeOf (object fields) → Except String α}
    (hc : find fields k = some c) (h : ∀ lt, f c lt = .ok v) :
    required (object fields) k f = .ok v := by
  rw [← field?_object] at hc
  unfold required; split
  · next h' => rw [hc] at h'; cases h'; apply h
  · next h' => rw [hc] at h'; cases h'`;

export const mapOption = `/-- Converts the value of an optional property, if there is one. -/
def mapOption [SizeOf α] (x : Option α) (f : (a : α) → sizeOf a < sizeOf x → Json) : Option Json :=
  match x with
  | none => none
  | some a => some (f a (by simp))`;

export const optional = `/-- Reads a property that can be missing. -/
def optional (j : Json) (k : String) (f : (c : Json) → sizeOf c < sizeOf j → Except String α) :
    Except String (Option α) :=
  match h : field? j k with
  | some c => some <$> f c (field?_sizeOf h)
  | none => .ok none

theorem optional_object [SizeOf α] {fields : List (String × Option Json)} {k : String} {v : Option α}
    {g : (a : α) → sizeOf a < sizeOf v → Json}
    {f : (c : Json) → sizeOf c < sizeOf (object fields) → Except String α}
    (hc : find fields k = mapOption v g) (h : ∀ a lt lt', f (g a lt) lt' = .ok a) :
    optional (object fields) k f = .ok v := by
  rw [← field?_object] at hc
  unfold optional; split
  · next h' => rw [hc] at h'; cases v with
    | none => cases h'
    | some a => cases h'; exact map_ok _ (h ..)
  · next h' => rw [hc] at h'; cases v with
    | none => rfl
    | some a => cases h'`;

export const nullable = `/-- Reads a value that can be \`null\`. -/
def nullable (j : Json) (f : (c : Json) → sizeOf c ≤ sizeOf j → Except String α) :
    Except String (Option α) :=
  if j matches .null then .ok none else some <$> f j (Nat.le_refl _)

theorem nullable_ok {j : Json} {f : (c : Json) → sizeOf c ≤ sizeOf j → Except String α}
    {a : α} (hn : j ≠ .null) (h : ∀ le, f j le = .ok a) : nullable j f = .ok (some a) := by
  cases j <;> first | contradiction | exact map_ok _ (h _)`;

export const ofOption = `/-- Writes a value that can be \`null\`. -/
def ofOption [SizeOf α] (x : Option α) (f : (a : α) → sizeOf a < sizeOf x → Json) : Json :=
  match x with
  | none => .null
  | some a => f a (by simp)

theorem nullable_ofOption [SizeOf α] {x : Option α} {g : (a : α) → sizeOf a < sizeOf x → Json}
    {f : (c : Json) → sizeOf c ≤ sizeOf (ofOption x g) → Except String α}
    (hn : ∀ a lt, g a lt ≠ .null) (h : ∀ a lt le, f (g a lt) le = .ok a) :
    nullable (ofOption x g) f = .ok x := by
  cases x with
  | none => rfl
  | some a => exact nullable_ok (hn _ _) fun _ => h _ _ _`;

export const optionalNullable = `/-- Reads a property that can be missing or \`null\`. -/
def optionalNullable (j : Json) (k : String)
    (f : (c : Json) → sizeOf c < sizeOf j → Except String α) : Except String (Option α) :=
  match h : field? j k with
  | some c => nullable c fun c' h' => f c' (Nat.lt_of_le_of_lt h' (field?_sizeOf h))
  | none => .ok none

theorem optionalNullable_object [SizeOf α] {fields : List (String × Option Json)} {k : String} {v : Option α}
    {g : (a : α) → sizeOf a < sizeOf v → Json}
    {f : (c : Json) → sizeOf c < sizeOf (object fields) → Except String α}
    (hc : find fields k = mapOption v g) (hn : ∀ a lt, g a lt ≠ .null)
    (h : ∀ a lt lt', f (g a lt) lt' = .ok a) :
    optionalNullable (object fields) k f = .ok v := by
  rw [← field?_object] at hc
  unfold optionalNullable; split
  · next h' => rw [hc] at h'; cases v with
    | none => cases h'
    | some a => cases h'; exact nullable_ok (hn _ _) fun _ => h _ _ _
  · next h' => rw [hc] at h'; cases v with
    | none => rfl
    | some a => cases h'`;

export const arrays = `/-- Writes an array. -/
def ofArray [SizeOf α] (xs : Array α) (f : (a : α) → sizeOf a < sizeOf xs → Json) : Json :=
  .arr (xs.attach.map fun ⟨a, h⟩ => f a (Array.sizeOf_lt_of_mem h))

/-- Reads an array. -/
def array (j : Json) (f : (c : Json) → sizeOf c < sizeOf j → Except String α) :
    Except String (Array α) :=
  match j with
  | .arr xs => xs.attach.mapM fun ⟨c, h⟩ => f c (by have := Array.sizeOf_lt_of_mem h; simp; omega)
  | _ => .error "expected an array"

theorem array_ofArray [SizeOf α] {xs : Array α} {g : (a : α) → sizeOf a < sizeOf xs → Json}
    {f : (c : Json) → sizeOf c < sizeOf (ofArray xs g) → Except String α}
    (h : ∀ a lt lt', f (g a lt) lt' = .ok a) : array (ofArray xs g) f = .ok xs := by
  simp only [array, ofArray, Array.attach_map, Array.mapM_map]
  refine (congrArg (Array.mapM · xs.attach.attach)
    (funext (g := fun a => pure a.1.1) fun a => h a.1.1 _ _)).trans ?_
  rw [Array.mapM_pure]
  exact congrArg Except.ok (Array.map_map.symm.trans (by
    rw [Array.attach_map_subtype_val, Array.attach_map_subtype_val]))`;

export const maps = `def ofImpl [SizeOf α] : (t : Impl String fun _ => α) → ((a : α) → sizeOf a < sizeOf t → Json) →
    Impl String fun _ => Json
  | .leaf, _ => .leaf
  | .inner n k v l r, f => .inner n k (f v (by simp; omega))
      (ofImpl l fun a h => f a (by simp; omega)) (ofImpl r fun a h => f a (by simp; omega))

/-- Writes a map. -/
def ofMap [SizeOf α] (m : JsonMap α) (f : (a : α) → sizeOf a < sizeOf m → Json) : Json :=
  .obj ⟨⟨ofImpl m.inner.inner fun a h => f a (by obtain ⟨⟨t⟩⟩ := m; simp at *; omega)⟩⟩

def toImpl : (t : Impl String fun _ => Json) →
    ((c : Json) → sizeOf c < sizeOf t → Except String α) → Except String (Impl String fun _ => α)
  | .leaf, _ => .ok .leaf
  | .inner n k v l r, f => do
    let v ← f v (by simp; omega)
    let l ← toImpl l fun c h => f c (by simp; omega)
    let r ← toImpl r fun c h => f c (by simp; omega)
    return .inner n k v l r

/-- Reads a map. -/
def map (j : Json) (f : (c : Json) → sizeOf c < sizeOf j → Except String α) :
    Except String (JsonMap α) :=
  match j with
  | .obj ⟨⟨t⟩⟩ => (fun t => ⟨⟨t⟩⟩) <$> toImpl t fun c h => f c (by simp; omega)
  | _ => .error "expected an object"

theorem toImpl_ofImpl [SizeOf α] (t : Impl String fun _ => α) (g : (a : α) → sizeOf a < sizeOf t → Json)
    (f : (c : Json) → sizeOf c < sizeOf (ofImpl t g) → Except String α)
    (h : ∀ a lt lt', f (g a lt) lt' = .ok a) : toImpl (ofImpl t g) f = .ok t := by
  induction t with
  | leaf => rfl
  | inner n k v l r ihl ihr =>
    exact bind_ok (h ..) (bind_ok (ihl _ _ fun _ _ _ => h ..) (bind_ok (ihr _ _ fun _ _ _ => h ..) rfl))

theorem map_ofMap [SizeOf α] {m : JsonMap α} {g : (a : α) → sizeOf a < sizeOf m → Json}
    {f : (c : Json) → sizeOf c < sizeOf (ofMap m g) → Except String α}
    (h : ∀ a lt lt', f (g a lt) lt' = .ok a) : map (ofMap m g) f = .ok m :=
  map_ok _ (toImpl_ofImpl _ _ _ fun _ _ _ => h ..)`;

export const integers = `/-- Divides by \`10^exponent\`, if the result is a whole number. -/
def toInt : Int → Nat → Except String Int
  | m, 0 => .ok m
  | m, e + 1 => if m = 0 then .ok 0 else
    if m % 10 = 0 then toInt (m / 10) e else .error "expected an integer"`;

export const kinds = `/-- The kind of a JSON value, to tell the cases of a union apart. -/
inductive Kind where
  | null | boolean | number | string | array | object

def kind : Json → Kind
  | .null => .null
  | .bool _ => .boolean
  | .num _ => .number
  | .str _ => .string
  | .arr _ => .array
  | .obj _ => .object`;

export const classes = `/-- Conversion to and from JSON, with a proof that converting back gives the same value. -/
class JsonCodec (α : Type) where
  toJson : α → Json
  fromJson : Json → Except String α
  roundTrip : ∀ x, fromJson (toJson x) = .ok x

/-- Types whose values are never written as \`null\`, so that \`Option\` can use it. -/
class NotNull (α : Type) [JsonCodec α] : Prop where
  notNull : ∀ x : α, JsonCodec.toJson x ≠ .null

export JsonCodec (toJson fromJson)`;

export const anyCodec = "instance : JsonCodec Json := ⟨id, .ok, fun _ => rfl⟩";

export const nullCodec = `instance : JsonCodec Unit where
  toJson _ := .null
  fromJson | .null => .ok () | _ => .error "expected null"
  roundTrip _ := rfl`;

export const boolCodec = `instance : JsonCodec Bool where
  toJson := .bool
  fromJson | .bool b => .ok b | _ => .error "expected a Boolean"
  roundTrip _ := rfl
instance : NotNull Bool := ⟨nofun⟩`;

export const integerCodec = `instance : JsonCodec Int where
  toJson n := .num ⟨n, 0⟩
  fromJson | .num ⟨m, e⟩ => toInt m e | _ => .error "expected an integer"
  roundTrip _ := rfl
instance : NotNull Int := ⟨nofun⟩`;

export const doubleCodec = `instance : JsonCodec JsonNumber where
  toJson := .num
  fromJson | .num n => .ok n | _ => .error "expected a number"
  roundTrip _ := rfl
instance : NotNull JsonNumber := ⟨nofun⟩`;

export const stringCodec = `instance : JsonCodec String where
  toJson := .str
  fromJson | .str s => .ok s | _ => .error "expected a string"
  roundTrip _ := rfl
instance : NotNull String := ⟨nofun⟩`;

export const arrayCodec = `instance [JsonCodec α] : JsonCodec (Array α) where
  toJson xs := ofArray xs fun a _ => JsonCodec.toJson a
  fromJson j := array j fun c _ => JsonCodec.fromJson c
  roundTrip _ := array_ofArray fun _ _ _ => JsonCodec.roundTrip _
instance [JsonCodec α] : NotNull (Array α) := ⟨nofun⟩`;

export const mapCodec = `instance [JsonCodec α] : JsonCodec (JsonMap α) where
  toJson m := ofMap m fun a _ => JsonCodec.toJson a
  fromJson j := map j fun c _ => JsonCodec.fromJson c
  roundTrip _ := map_ofMap fun _ _ _ => JsonCodec.roundTrip _
instance [JsonCodec α] : NotNull (JsonMap α) := ⟨nofun⟩`;

export const optionCodec = `instance [JsonCodec α] [NotNull α] : JsonCodec (Option α) where
  toJson x := ofOption x fun a _ => JsonCodec.toJson a
  fromJson j := nullable j fun c _ => JsonCodec.fromJson c
  roundTrip _ := nullable_ofOption (fun _ _ => NotNull.notNull _) fun _ _ _ => JsonCodec.roundTrip _`;

export const read = `/-- Reads a value whose type has a codec. -/
abbrev read [JsonCodec α] {p : Json → Prop} (c : Json) (_ : p c) : Except String α := JsonCodec.fromJson c`;

export const field = `/-- What to write for a property. -/
abbrev field [JsonCodec α] (x : α) : Option Json := some (JsonCodec.toJson x)`;

export const optField = `/-- What to write for a property that can be missing. -/
abbrev optField [SizeOf α] [JsonCodec α] (x : Option α) : Option Json :=
  mapOption x fun a _ => JsonCodec.toJson a`;
