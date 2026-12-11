import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSessionFromRequest } from '@/lib/auth'
import { recruiterAccess } from '@/lib/screen/recruiter/access'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req)
    if (!session) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 })

    // Lightweight list for pickers / filters (New Position, list filters).
    if (new URL(req.url).searchParams.get('lite') === '1') {
      const lite = await prisma.client.findMany({
        where: { agencyId: session.agencyId },
        select: { id: true, name: true, managerEmail: true, status: true },
        orderBy: { name: 'asc' },
      })
      return NextResponse.json(lite)
    }

    const clients = await prisma.client.findMany({
      where:   { agencyId: session.agencyId },
      orderBy: { createdAt: 'desc' },
      include: {
        // Tenant isolation: only this agency's positions, even if another
        // agency's position points at this client id.
        _count: { select: { positions: { where: { agencyId: session.agencyId } } } },
        positions: {
          where: { agencyId: session.agencyId },
          select: {
            id: true, title: true, status: true,
            _count: { select: { candidates: true, interviews: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    })

    return NextResponse.json(clients)
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to fetch clients'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    // Write route: recruiters + admins only (viewers are read-only), as on other Screen writes.
    const access = recruiterAccess(req, { edit: true })
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
    const session = access.session

    const body = await req.json()
    const { name, industry, website, contactName, contactEmail, contactPhone, managerEmail, l2Threshold } = body

    if (!name?.trim()) return NextResponse.json({ error: 'name required' }, { status: 400 })

    const client = await prisma.client.create({
      data: {
        agencyId:     session.agencyId,
        name:         name.trim(),
        industry:     industry || null,
        website:      website  || null,
        contactName:  contactName  || null,
        contactEmail: contactEmail || null,
        contactPhone: contactPhone || null,
        managerEmail: managerEmail || null,
        l2Threshold:  typeof l2Threshold === 'number' ? l2Threshold : 75,
      },
    })

    return NextResponse.json(client, { status: 201 })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to create client'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
