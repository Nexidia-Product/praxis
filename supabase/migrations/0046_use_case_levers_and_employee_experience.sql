-- =============================================================================
-- Use case levers, blended-assessment flag, Employee Experience, and the
-- specification's secondary objectives.
-- =============================================================================
--
-- Follows the realignment of Praxis to the Agentic Analytics foundation
-- specification and use-case register (December 2026). Run this BEFORE
-- deploying the code that reads `lever` / `in_blended_assessment` and the
-- renamed objective.
--
--   1. use_cases.lever: Prevent, Automate, Augment, Optimize or Outside the
--      levers (null until set).
--   2. use_cases.in_blended_assessment: true for the register's priority use
--      cases.
--   3. The objective "Agent Experience" is renamed "Employee Experience" on
--      projects and use cases.
--   4. The specification's "also supports" outcomes become the priority use
--      cases' secondary objectives, and member projects inherit them.

-- 1 + 2 ----------------------------------------------------------------------
alter table public.use_cases
  add column if not exists lever text null,
  add column if not exists in_blended_assessment boolean not null default false;

alter table public.use_cases
  drop constraint if exists use_cases_lever_check;
alter table public.use_cases
  add constraint use_cases_lever_check
  check (lever is null or lever in
    ('Prevent', 'Automate', 'Augment', 'Optimize', 'Outside the levers'));

update public.use_cases u
   set lever = v.lever,
       in_blended_assessment = v.blended
  from (values
    ('Self-Service Gaps', 'Prevent', true),
    ('Process Friction', 'Prevent', true),
    ('Product Friction', 'Prevent', true),
    ('Proactive Outreach', 'Prevent', true),
    ('Resolution and Repeat Contacts', 'Prevent', true),
    ('Automation Analysis', 'Automate', true),
    ('AI Agent Performance', 'Automate', true),
    ('Knowledge Gaps', 'Augment', true),
    ('Agent Assist Adoption and Impact', 'Augment', true),
    ('Hold Time Analysis', 'Augment', true),
    ('Work Avoidance', 'Augment', true),
    ('Offer Rate', 'Augment', true),
    ('Agent Sales Behaviors', 'Augment', true),
    ('Transfer Analysis', 'Optimize', true),
    ('Risks and Controls', 'Outside the levers', true),
    ('Abandonment and Queue Experience', 'Optimize', false),
    ('Agent Burnout and Attrition Risk', 'Optimize', false),
    ('Agent Process Adherence', 'Augment', false),
    ('Agent Utilization and Shrinkage', 'Optimize', false),
    ('Automated Quality', 'Augment', false),
    ('Channel Shift and Channel Failure', 'Optimize', false),
    ('Collections Effectiveness', 'Augment', false),
    ('Complaints Management', 'Outside the levers', false),
    ('Consumer AI Agent Callers', 'Optimize', false),
    ('Customer Mistreatment by Agents', 'Augment', false),
    ('Demand and Staffing Drivers', 'Optimize', false),
    ('Desktop and System Friction', 'Augment', false),
    ('Dynamic Routing and Reskilling', 'Optimize', false),
    ('Forecast Accuracy and Schedule Optimization', 'Optimize', false),
    ('Journey-to-Revenue Attribution', 'Outside the levers', false),
    ('New Hire Performance', 'Augment', false),
    ('Outbound Sales Effectiveness', 'Augment', false),
    ('Product Feedback', 'Outside the levers', false),
    ('Retention and Save Effectiveness', 'Augment', false),
    ('Survey Linkage and Predicted CSAT', 'Outside the levers', false),
    ('System Integration Readiness', 'Automate', false)
  ) as v(name, lever, blended)
 where u.name = v.name;

-- 3 --------------------------------------------------------------------------
update public.projects
   set primary_objective = 'Employee Experience'
 where primary_objective = 'Agent Experience';

update public.projects
   set secondary_objectives = (
     select coalesce(jsonb_agg(
              case when e = 'Agent Experience'
                   then to_jsonb('Employee Experience'::text)
                   else to_jsonb(e) end), '[]'::jsonb)
       from jsonb_array_elements_text(secondary_objectives) as e)
 where secondary_objectives ? 'Agent Experience';

update public.use_cases
   set primary_objective = 'Employee Experience'
 where primary_objective = 'Agent Experience';

update public.use_cases
   set secondary_objectives = array_replace(
         secondary_objectives, 'Agent Experience', 'Employee Experience')
 where 'Agent Experience' = any (secondary_objectives);

-- 4 --------------------------------------------------------------------------
update public.use_cases u
   set secondary_objectives = v.secondary
  from (values
    ('Self-Service Gaps', array['Cost-to-Serve']::text[]),
    ('Process Friction', array['Cost-to-Serve', 'Revenue']::text[]),
    ('Product Friction', array['Cost-to-Serve', 'Revenue']::text[]),
    ('Proactive Outreach', array['Cost-to-Serve', 'Customer Experience']::text[]),
    ('Resolution and Repeat Contacts', array['Cost-to-Serve']::text[]),
    ('Automation Analysis', array['Customer Experience']::text[]),
    ('AI Agent Performance', array['Customer Experience']::text[]),
    ('Knowledge Gaps', array['Employee Experience', 'Customer Experience']::text[]),
    ('Agent Assist Adoption and Impact', array['Employee Experience']::text[]),
    ('Hold Time Analysis', array['Customer Experience']::text[]),
    ('Work Avoidance', array['Customer Experience', 'Employee Experience']::text[]),
    ('Offer Rate', array['Customer Experience']::text[]),
    ('Agent Sales Behaviors', array['Customer Experience']::text[]),
    ('Transfer Analysis', array['Customer Experience']::text[]),
    ('Risks and Controls', array['Customer Experience']::text[])
  ) as v(name, secondary)
 where u.name = v.name
   and u.primary_objective is not null;

-- Member projects inherit their use case's objectives (same rule as 0038).
update public.projects p
   set primary_objective = uc.primary_objective,
       secondary_objectives = to_jsonb(uc.secondary_objectives)
  from public.use_cases uc
 where p.project_id = any (uc.member_project_ids)
   and uc.primary_objective is not null
   and (
     p.primary_objective is distinct from uc.primary_objective
     or p.secondary_objectives is distinct from to_jsonb(uc.secondary_objectives)
   );
