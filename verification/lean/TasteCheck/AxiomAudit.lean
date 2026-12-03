import TasteCheck

/-!
# Axiom audit

`#print axioms` for every theorem in the `TasteCheck` library. `verify.sh` runs this file,
fails on any axiom outside Lean's standard three (`propext`, `Quot.sound`, `Classical.choice`),
and fails if a theorem is added to a module without being listed here.
-/

-- Gate
#print axioms TasteCheck.Gate.checkOk_iff
#print axioms TasteCheck.Gate.required_accepted_is_pass
#print axioms TasteCheck.Gate.rowKnown_iff
#print axioms TasteCheck.Gate.ship_iff
#print axioms TasteCheck.Gate.required_missing_holds
#print axioms TasteCheck.Gate.duplicate_row_holds
#print axioms TasteCheck.Gate.add_blocker_holds
#print axioms TasteCheck.Gate.optional_na_sound
#print axioms TasteCheck.Gate.unknown_check_holds
#print axioms TasteCheck.Gate.ship_rows_bijective
#print axioms TasteCheck.Gate.unknown_status_holds
#print axioms TasteCheck.Gate.parse_status_case_sensitive
#print axioms TasteCheck.Gate.accepted_of_weaker
#print axioms TasteCheck.Gate.forall2_rowsFor
#print axioms TasteCheck.Gate.forall2_mem_right
#print axioms TasteCheck.Gate.ledgerWeaker_singleton
#print axioms TasteCheck.Gate.degrade_no_promotion
#print axioms TasteCheck.Gate.profile_cannot_change_objective
#print axioms TasteCheck.Gate.same_evidence_same_decision

-- Color
#print axioms TasteCheck.Color.lin_table_size
#print axioms TasteCheck.Color.lin_table_certified
#print axioms TasteCheck.Color.lin_table_monotone
#print axioms TasteCheck.Color.lin_black
#print axioms TasteCheck.Color.lin_white
#print axioms TasteCheck.Color.lin_le_one
#print axioms TasteCheck.Color.linear_branch_boundary
#print axioms TasteCheck.Color.legacy_threshold_agrees_on_8bit
#print axioms TasteCheck.Color.contrast_bounds
#print axioms TasteCheck.Color.contrast_symmetric
#print axioms TasteCheck.Color.equal_luminance_ratio_one
#print axioms TasteCheck.Color.ratio_den_pos
#print axioms TasteCheck.Color.white_exact
#print axioms TasteCheck.Color.black_exact
#print axioms TasteCheck.Color.black_white_ratio_21
#print axioms TasteCheck.Color.aa_pass_sound
#print axioms TasteCheck.Color.aa_fail_sound
#print axioms TasteCheck.Color.verdict_symmetric
#print axioms TasteCheck.Color.over_bounds
#print axioms TasteCheck.Color.over_between
#print axioms TasteCheck.Color.over_opaque
#print axioms TasteCheck.Color.over_transparent
#print axioms TasteCheck.Color.theme_matrix_sound
#print axioms TasteCheck.Color.theme_missing_token_fails
#print axioms TasteCheck.Color.rounding_trap_4_50_fails
#print axioms TasteCheck.Color.just_above_4_50_passes
#print axioms TasteCheck.Color.rounding_trap_3_00_fails
#print axioms TasteCheck.Color.just_above_3_00_passes
#print axioms TasteCheck.Color.gray_767676_on_white_passes
#print axioms TasteCheck.Color.gray_777777_on_white_fails

-- Geometry
#print axioms TasteCheck.Geometry.concentric_nonneg
#print axioms TasteCheck.Geometry.concentric_le_outer
#print axioms TasteCheck.Geometry.concentric_exact
#print axioms TasteCheck.Geometry.concentric_square_when_pad_exceeds
#print axioms TasteCheck.Geometry.concentric_antitone_pad
#print axioms TasteCheck.Geometry.concentric_monotone_outer
#print axioms TasteCheck.Geometry.concentric_compose
#print axioms TasteCheck.Geometry.same_radius_pinches
#print axioms TasteCheck.Geometry.nest_non_pinching
#print axioms TasteCheck.Geometry.chainLt_head
#print axioms TasteCheck.Geometry.chainLt_pairwise
#print axioms TasteCheck.Geometry.separated_strict
#print axioms TasteCheck.Geometry.hierarchy_separated
#print axioms TasteCheck.Geometry.hierarchy_strict
#print axioms TasteCheck.Geometry.linear_ladder_not_separated
#print axioms TasteCheck.Geometry.zoom_reaches_200
#print axioms TasteCheck.Geometry.pure_vw_never_scales
#print axioms TasteCheck.Geometry.pure_vw_fails_200
#print axioms TasteCheck.Geometry.clamp_noninversion
#print axioms TasteCheck.Geometry.clamp_strict_separation
#print axioms TasteCheck.Geometry.affine_ticks_sound
#print axioms TasteCheck.Geometry.tickErr_translation
#print axioms TasteCheck.Geometry.ticks_translation_invariant
#print axioms TasteCheck.Geometry.inter_area_le_right
#print axioms TasteCheck.Geometry.inter_area_le_left
#print axioms TasteCheck.Geometry.intersection_bounded
#print axioms TasteCheck.Geometry.clip_chain_antitone
#print axioms TasteCheck.Geometry.clip_le_subject
#print axioms TasteCheck.Geometry.passes_target_sound
#print axioms TasteCheck.Geometry.undersized_crowded_fails
#print axioms TasteCheck.Geometry.undersized_spaced_passes

-- Latch
#print axioms TasteCheck.Latch.never_back_to_ship
#print axioms TasteCheck.Latch.hold_terminal
#print axioms TasteCheck.Latch.error_terminal
#print axioms TasteCheck.Latch.caller_hold_unless_ship
#print axioms TasteCheck.Latch.decided_run_ship
#print axioms TasteCheck.Latch.ship_only_by_single_move
#print axioms TasteCheck.Latch.current_error_reopens_stale_ship
#print axioms TasteCheck.Latch.error_never_moves_gate
#print axioms TasteCheck.Latch.fixed_error_keeps_latch
#print axioms TasteCheck.Latch.hold_closes_gate
#print axioms TasteCheck.Latch.latch_blocks
#print axioms TasteCheck.Latch.fixed_error_cannot_reopen_stale_ship
#print axioms TasteCheck.Latch.fixed_latch_cleared_only_by_gate_verdict
#print axioms TasteCheck.Latch.fixed_error_preserves_latches

-- EvalIntegrity
#print axioms TasteCheck.EvalIntegrity.unmask_mask
#print axioms TasteCheck.EvalIntegrity.mask_unmask
#print axioms TasteCheck.EvalIntegrity.mask_injective
#print axioms TasteCheck.EvalIntegrity.public_order_unmasks
#print axioms TasteCheck.EvalIntegrity.schedule_bijection
#print axioms TasteCheck.EvalIntegrity.fixed_rejects_foreign
#print axioms TasteCheck.EvalIntegrity.current_accepts_foreign
#print axioms TasteCheck.EvalIntegrity.synth_fixed_iff
#print axioms TasteCheck.EvalIntegrity.claim_requires_admission
#print axioms TasteCheck.EvalIntegrity.sumInt_neg
#print axioms TasteCheck.EvalIntegrity.dimDelta_swap
#print axioms TasteCheck.EvalIntegrity.paired_label_swap
#print axioms TasteCheck.EvalIntegrity.total_label_swap
#print axioms TasteCheck.EvalIntegrity.hard_regression_veto
#print axioms TasteCheck.EvalIntegrity.mandatory_regression_veto
#print axioms TasteCheck.EvalIntegrity.improved_requires_quorum
#print axioms TasteCheck.EvalIntegrity.abstentions_not_decisive
#print axioms TasteCheck.EvalIntegrity.exact_060_is_improved
#print axioms TasteCheck.EvalIntegrity.below_060_not_improved
#print axioms TasteCheck.EvalIntegrity.swap_of_improved_regresses_or_not_improved
