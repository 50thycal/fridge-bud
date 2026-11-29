'use client';

import { useState, useRef } from 'react';
import Link from 'next/link';
import { useInventory } from '@/hooks/useInventory';
import { useMeals } from '@/hooks/useMeals';
import { useMealPatterns } from '@/hooks/useMealPatterns';
import { useGrocery } from '@/hooks/useGrocery';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { BottomNav } from '@/components/ui/BottomNav';
import { AddMealSheet } from '@/components/meals/AddMealSheet';
import { EditMealSheet } from '@/components/meals/EditMealSheet';
import { MealPatternCard } from '@/components/meals/MealPatternCard';
import { MealOpportunity, MealPattern, IngredientSlot, ComponentStatus } from '@/lib/types';
import { householdMealPatterns } from '@/data/meal-patterns';
import { inferCategory } from '@/lib/catalog-meals';

type ViewMode = 'suggestions' | 'library';

export default function MealsPage() {
  const { items } = useInventory();
  const { patterns, add, update, remove } = useMealPatterns();
  const { household, device, ready } = useMeals(items, patterns);
  const { add: addToGrocery } = useGrocery(items);

  const [viewMode, setViewMode] = useState<ViewMode>('suggestions');
  const [showAddSheet, setShowAddSheet] = useState(false);
  const [editingPattern, setEditingPattern] = useState<MealPattern | null>(null);

  const handleAddMissingToGrocery = (missing: IngredientSlot[], mealName: string) => {
    missing.forEach((slot) => {
      const itemName = slot.specificItems?.[0] || slot.role;
      addToGrocery(
        itemName,
        slot.acceptedCategories?.[0] || inferCategory(itemName) || 'other',
        `For ${mealName}`,
        'opportunity'
      );
    });
  };

  return (
    <div className="min-h-screen bg-zinc-950 pb-24">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-zinc-950 border-b border-zinc-800">
        <div className="p-4">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h1 className="text-2xl font-bold">Meals</h1>
              <p className="text-zinc-500 mt-1">
                {viewMode === 'suggestions'
                  ? `${ready.length} ready now`
                  : `${householdMealPatterns.length} household · ${patterns.length} on this device`}
              </p>
            </div>
            <Button onClick={() => setShowAddSheet(true)} size="md">
              + Add
            </Button>
          </div>

          {/* View Mode Tabs */}
          <div className="flex gap-2">
            <button
              onClick={() => setViewMode('suggestions')}
              className={`flex-1 py-2 px-4 rounded-full font-medium transition-colors ${
                viewMode === 'suggestions'
                  ? 'bg-green-600 text-white'
                  : 'bg-zinc-800 text-zinc-400 hover:text-white'
              }`}
            >
              Suggestions
            </button>
            <button
              onClick={() => setViewMode('library')}
              className={`flex-1 py-2 px-4 rounded-full font-medium transition-colors ${
                viewMode === 'library'
                  ? 'bg-green-600 text-white'
                  : 'bg-zinc-800 text-zinc-400 hover:text-white'
              }`}
            >
              Library
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="p-4 space-y-6">
        <Link href="/food" className="block rounded-xl border border-green-800 p-4 text-green-300">
          Open our shared food catalog →
          <span className="block text-sm text-zinc-400 mt-1">Household meals come from the catalog. Meals added or edited here are drafts on this device; export them from the catalog page to save them through GitHub.</span>
        </Link>
        {viewMode === 'suggestions' ? (
          <SuggestionsView
            items={items}
            household={household}
            device={device}
            onAddMissingToGrocery={handleAddMissingToGrocery}
          />
        ) : (
          <LibraryView
            patterns={patterns}
            onEdit={setEditingPattern}
            onDelete={remove}
          />
        )}
      </div>

      {/* Sheets */}
      {showAddSheet && (
        <AddMealSheet
          onAdd={add}
          onClose={() => setShowAddSheet(false)}
        />
      )}

      {editingPattern && (
        <EditMealSheet
          pattern={editingPattern}
          onUpdate={(updates) => update(editingPattern.id, updates)}
          onDelete={() => remove(editingPattern.id)}
          onClose={() => setEditingPattern(null)}
        />
      )}

      <BottomNav />
    </div>
  );
}

// Suggestions View Component
function SuggestionsView({
  items,
  household,
  device,
  onAddMissingToGrocery,
}: {
  items: unknown[];
  household: MealOpportunity[];
  device: MealOpportunity[];
  onAddMissingToGrocery: (missing: IngredientSlot[], mealName: string) => void;
}) {
  const [showDevice, setShowDevice] = useState(false);

  if (items.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-zinc-500 text-lg mb-2">No inventory yet</p>
        <p className="text-zinc-600">Add items to see meal suggestions</p>
      </div>
    );
  }

  const deviceUsable = device.filter(o => o.frictionLevel !== 'needsShopping');

  return (
    <>
      {/* Swipe hint */}
      <p className="text-xs text-zinc-600 text-center mb-4">
        Swipe right to add missing ingredients to grocery list
      </p>

      <OpportunitySections opportunities={household} onAddMissingToGrocery={onAddMissingToGrocery} />

      {household.length > 0 && household.every(o => o.frictionLevel === 'needsShopping') && (
        <div className="text-center py-6">
          <p className="text-zinc-500 text-lg mb-2">No household meals ready</p>
          <p className="text-zinc-600">Add more items to your inventory</p>
        </div>
      )}

      {device.length > 0 && (
        <section className="pt-2 border-t border-zinc-800">
          <button
            onClick={() => setShowDevice(v => !v)}
            className="w-full flex justify-between items-center py-3 text-left text-zinc-400"
          >
            <span className="font-semibold">
              Other meals on this device ({deviceUsable.length} ready or close)
            </span>
            <span>{showDevice ? '▾' : '▸'}</span>
          </button>
          {showDevice && (
            <div className="space-y-6">
              <OpportunitySections opportunities={device} onAddMissingToGrocery={onAddMissingToGrocery} />
            </div>
          )}
        </section>
      )}
    </>
  );
}

function OpportunitySections({
  opportunities,
  onAddMissingToGrocery,
}: {
  opportunities: MealOpportunity[];
  onAddMissingToGrocery: (missing: IngredientSlot[], mealName: string) => void;
}) {
  const sections: { level: MealOpportunity['frictionLevel']; title: string; color: string; limit?: number }[] = [
    { level: 'ready', title: 'Ready Now', color: 'text-green-500' },
    { level: 'oneAway', title: 'One Ingredient Away', color: 'text-yellow-500' },
    { level: 'needsShopping', title: 'Need Shopping', color: 'text-zinc-500', limit: 5 },
  ];

  return (
    <>
      {sections.map(({ level, title, color, limit }) => {
        const list = opportunities.filter(o => o.frictionLevel === level).slice(0, limit);
        if (list.length === 0) return null;
        return (
          <section key={level}>
            <h2 className={`text-lg font-semibold ${color} mb-3`}>{title}</h2>
            <div className="space-y-3">
              {list.map((opportunity) => (
                <MealOpportunityCard
                  key={opportunity.pattern.id}
                  opportunity={opportunity}
                  onAddToGrocery={() => onAddMissingToGrocery(opportunity.missing, opportunity.pattern.name)}
                />
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

// Library View Component
function LibraryView({
  patterns,
  onEdit,
  onDelete,
}: {
  patterns: MealPattern[];
  onEdit: (pattern: MealPattern) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <>
      {/* Swipe hint */}
      <p className="text-xs text-zinc-600 text-center mb-4">
        Swipe left to delete • Swipe right to edit
      </p>

      {/* Household meals (read-only, from the shared catalog) */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-400 mb-1">
          Household meals ({householdMealPatterns.length})
        </h2>
        <p className="text-xs text-zinc-600 mb-3">From the shared catalog. Change these through a catalog update.</p>
        <div className="space-y-2">
          {householdMealPatterns.map((pattern) => (
            <Link
              key={pattern.id}
              href="/food"
              className="flex justify-between items-center bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3"
            >
              <div>
                <div className="font-medium text-white">{pattern.name}</div>
                <div className="text-xs text-zinc-500 capitalize">
                  {[pattern.preparedBy, ...pattern.mealTypes.map(t => (t === 'dinner' ? 'supper' : t))].filter(Boolean).join(' · ')}
                </div>
              </div>
              {pattern.auditStatus === 'needs-audit' && <AuditBadge />}
            </Link>
          ))}
        </div>
      </section>

      {/* Device meals (editable local drafts) */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-400 mb-3">
          On this device ({patterns.length})
        </h2>
        <div className="space-y-3">
          {patterns.map((pattern) => (
            <MealPatternCard
              key={pattern.id}
              pattern={pattern}
              onEdit={() => onEdit(pattern)}
              onDelete={() => onDelete(pattern.id)}
            />
          ))}
        </div>
      </section>
    </>
  );
}

// Meal Opportunity Card (for suggestions view)
function MealOpportunityCard({
  opportunity,
  onAddToGrocery,
}: {
  opportunity: MealOpportunity;
  onAddToGrocery: () => void;
}) {
  const { pattern, score, satisfied, missing, usesAgingItems, frictionLevel, componentStatuses } = opportunity;
  const unconfirmedMissing = pattern.flexibleSlots.filter(
    slot => slot.certainty === 'draft' && !satisfied.some(s => s.slot === slot)
  );
  const [swipeX, setSwipeX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const [showAdded, setShowAdded] = useState(false);
  const startX = useRef(0);
  const currentX = useRef(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    startX.current = e.touches[0].clientX;
    currentX.current = e.touches[0].clientX;
    setIsSwiping(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isSwiping) return;
    currentX.current = e.touches[0].clientX;
    const diff = currentX.current - startX.current;
    // Only allow right swipe (positive values)
    const clampedDiff = Math.max(0, Math.min(100, diff));
    setSwipeX(clampedDiff);
  };

  const handleTouchEnd = () => {
    setIsSwiping(false);

    // Calculate diff directly from refs to avoid stale state
    const diff = currentX.current - startX.current;

    // Swipe right threshold for adding to grocery
    if (diff > 60 && missing.length > 0) {
      onAddToGrocery();
      setShowAdded(true);
      setTimeout(() => setShowAdded(false), 2000);
    }

    setSwipeX(0);
  };

  // Mouse events for desktop testing
  const handleMouseDown = (e: React.MouseEvent) => {
    startX.current = e.clientX;
    currentX.current = e.clientX;
    setIsSwiping(true);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isSwiping) return;
    currentX.current = e.clientX;
    const diff = currentX.current - startX.current;
    const clampedDiff = Math.max(0, Math.min(100, diff));
    setSwipeX(clampedDiff);
  };

  const handleMouseUp = () => {
    if (!isSwiping) return;
    setIsSwiping(false);

    // Calculate diff directly from refs to avoid stale state
    const diff = currentX.current - startX.current;

    if (diff > 60 && missing.length > 0) {
      onAddToGrocery();
      setShowAdded(true);
      setTimeout(() => setShowAdded(false), 2000);
    }

    setSwipeX(0);
  };

  const handleMouseLeave = () => {
    if (isSwiping) {
      setIsSwiping(false);
      setSwipeX(0);
    }
  };

  return (
    <div className="relative overflow-hidden rounded-xl">
      {/* Background action revealed on swipe right */}
      <div className="absolute inset-0 flex">
        <div
          className="flex-1 bg-green-600 flex items-center justify-start pl-4"
          style={{ opacity: swipeX > 0 ? Math.min(swipeX / 60, 1) : 0 }}
        >
          <span className="text-white font-medium">
            {missing.length > 0 ? 'Add to List' : 'Ready!'}
          </span>
        </div>
      </div>

      {/* Swipeable card */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        style={{
          transform: `translateX(${swipeX}px)`,
          transition: isSwiping ? 'none' : 'transform 0.2s ease-out',
        }}
        className="relative w-full bg-zinc-900 border border-zinc-800 rounded-xl p-4 select-none cursor-grab active:cursor-grabbing"
      >
        <div className="flex justify-between items-start mb-2">
          <div>
            <h3 className="font-semibold text-lg text-white">{pattern.name}</h3>
            {pattern.preparedBy && (
              <div className="text-xs text-zinc-500">{pattern.preparedBy} cooks</div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {pattern.auditStatus === 'needs-audit' && <AuditBadge />}
            {showAdded && (
              <span className="text-xs text-green-400 animate-pulse">Added!</span>
            )}
            <Badge
              variant={
                frictionLevel === 'ready'
                  ? 'success'
                  : frictionLevel === 'oneAway'
                  ? 'warning'
                  : 'default'
              }
            >
              {score}%
            </Badge>
          </div>
        </div>

        {pattern.description && (
          <p className="text-zinc-400 text-sm mb-3">{pattern.description}</p>
        )}

        {/* What you have */}
        {satisfied.length > 0 && (
          <div className="mb-2">
            <span className="text-xs text-zinc-500 uppercase tracking-wide">Have: </span>
            <span className="text-sm text-zinc-300">
              {satisfied.map(s => s.item.name).join(', ')}
            </span>
          </div>
        )}

        {/* What's missing */}
        {missing.length > 0 && (
          <div className="mb-2">
            <span className="text-xs text-zinc-500 uppercase tracking-wide">Need: </span>
            <span className="text-sm text-yellow-400">
              {missing.map(m => m.specificItems?.[0] || m.role).join(', ')}
            </span>
          </div>
        )}

        {/* Draft ingredients from the catalog audit: shown, never required */}
        {unconfirmedMissing.length > 0 && (
          <div className="mb-2">
            <span className="text-xs text-zinc-600 uppercase tracking-wide">Not yet confirmed: </span>
            <span className="text-sm text-zinc-500">
              {unconfirmedMissing.map(s => s.role).join(', ')}
            </span>
          </div>
        )}

        {/* Uses aging items callout */}
        {usesAgingItems.length > 0 && (
          <div className="mt-2 text-xs text-green-400">
            Uses items that should be eaten soon: {usesAgingItems.map(i => i.name).join(', ')}
          </div>
        )}

        {/* Component statuses (dressings, marinades, sauces) */}
        {componentStatuses && componentStatuses.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-zinc-800">
            {componentStatuses.map((status) => (
              <ComponentStatusBadge key={status.component.name} status={status} />
            ))}
          </div>
        )}

        {/* Tags */}
        <div className="flex flex-wrap gap-1 mt-3">
          {pattern.tags.slice(0, 3).map((tag) => (
            <span key={tag} className="text-xs text-zinc-500 bg-zinc-800 px-2 py-0.5 rounded">
              {tag}
            </span>
          ))}
          {pattern.effort && (
            <span className="text-xs text-zinc-600 bg-zinc-800/50 px-2 py-0.5 rounded capitalize">
              {pattern.effort}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// Component Status Badge (for dressings, marinades, sauces)
function ComponentStatusBadge({ status }: { status: ComponentStatus }) {
  const { component, missing, ready } = status;

  if (ready) {
    return (
      <div className="flex items-center gap-1.5 text-xs bg-green-900/30 text-green-400 px-2 py-1 rounded-lg">
        <span className="text-green-500">✓</span>
        <span>{component.name}</span>
      </div>
    );
  }

  // Not ready - show what's missing
  const missingNames = missing.map(m => m.specificItems?.[0] || m.role).join(', ');

  return (
    <div className="flex items-center gap-1.5 text-xs bg-zinc-800 text-zinc-400 px-2 py-1 rounded-lg">
      <span className="text-zinc-500">○</span>
      <span>{component.name}</span>
      <span className="text-zinc-600">·</span>
      <span className="text-yellow-500/80">need {missingNames}</span>
    </div>
  );
}


function AuditBadge() {
  return (
    <span
      className="text-xs text-amber-300/80 bg-amber-900/30 px-2 py-0.5 rounded whitespace-nowrap"
      title="Ingredient list awaiting Calvin's audit. Only confirmed ingredients decide readiness."
    >
      Audit pending
    </span>
  );
}
