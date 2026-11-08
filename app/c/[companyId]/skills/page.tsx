import React from 'react';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/os/dashboard/page-header';
import { SkillsCanvas } from '@/components/os/skills/skills-canvas';
import { Badge } from '@/components/os/badge';
import { readSkillsCatalog } from '@/lib/os/skills/catalog';
import { getActiveCompanyRoot } from '@/lib/os/active-company';
import { getEffectiveAgents } from '@/lib/get-effective-agents';

export const dynamic = 'force-dynamic';

export default async function SkillsPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  const [companyRoot, agents] = await Promise.all([
    getActiveCompanyRoot(companyId),
    getEffectiveAgents(),
  ]);

  if (!companyRoot) {
    notFound();
  }

  const activeAgent = agents.find((a) => a.id === companyId);
  const skills = await readSkillsCatalog(
    companyRoot,
    activeAgent?.name ?? companyId,
  );

  return (
    <div className="dash-content space-y-6 pb-12">
      <PageHeader
        title="Skills & Commands"
        subtext={`Operating capabilities and AI agent skills for ${
          activeAgent?.name ?? companyId
        } · Plain-files verified`}
        right={
          <Badge tone="accent">
            {skills.length} capabilities
          </Badge>
        }
      />

      <SkillsCanvas
        skills={skills}
        companyId={companyId}
        companyName={activeAgent?.name ?? companyId}
      />
    </div>
  );
}
