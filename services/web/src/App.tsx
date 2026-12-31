import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Gate from "./Gate";
import NotFound from "./pages/NotFound";
import Layout from "./Layout";
import Setup from "./pages/Setup";
import Login from "./pages/Login";
import Secrets from "./pages/Secrets";
import Dashboard from "./pages/Dashboard";
import Agents from "./pages/Agents";
import TeamsProjects from "./pages/TeamsProjects";
import NewAgent from "./pages/NewAgent";
import AgentDetail from "./pages/AgentDetail";
import Runs from "./pages/Runs";
import RunDetail from "./pages/RunDetail";
import Changes from "./pages/Changes";
import Relay from "./pages/Relay";
import Tickets from "./pages/Tickets";
import TicketDetail from "./pages/TicketDetail";
import Wiki from "./pages/Wiki";
import WikiPage from "./pages/WikiPage";
import Artifacts from "./pages/Artifacts";
import Studio from "./pages/Studio";
import Dlq from "./pages/Dlq";
import Memories from "./pages/Memories";
import Reporting from "./pages/Reporting";
import Reports from "./pages/Reports";
import Apps from "./pages/Apps";
import LiveViewPage from "./pages/LiveView";
import LiveViewEditor from "./pages/LiveViewEditor";
import StateApp from "./pages/StateApp";
import ProposalReview from "./pages/ProposalReview";
import Help from "./pages/Help";
import Schedules from "./pages/Schedules";
import Tasks from "./pages/Tasks";
import UiDesigner from "./pages/UiDesigner";
import UiDesignerPlay from "./pages/UiDesignerPlay";
import UiDesignerDocument from "./pages/UiDesignerDocument";
import RapidChats from "./pages/RapidChats";
import Village from "./pages/Village";
import VillageScene from "./pages/VillageScene";
import VillageReplay from "./pages/VillageReplay";
import VillageChanges from "./pages/VillageChanges";
import VillageSettings from "./pages/VillageSettings";
import VillageGlossary from "./pages/VillageGlossary";
import Skills from "./pages/Skills";
import Profile from "./pages/Profile";
import SettingsUsers from "./pages/SettingsUsers";
import SettingsGroups from "./pages/SettingsGroups";
import LocalPersonaSessions from "./pages/LocalPersonaSessions";
import Settings from "./pages/Settings";
import Backups from "./pages/Backups";
import RestoreReport from "./pages/RestoreReport";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Gate />}>
          <Route path="/setup" element={<Setup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/profile" element={<Profile />} />
          <Route element={<Layout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/agents" element={<Agents />} />
            <Route path="/teams-projects" element={<TeamsProjects />} />
            <Route path="/agents/new" element={<NewAgent />} />
            <Route path="/agents/:name" element={<AgentDetail />} />
            <Route path="/runs" element={<Runs />} />
            <Route path="/runs/:id" element={<RunDetail />} />
            <Route path="/relay" element={<Relay />} />
            {/* Conversations became Relay DMs (docs/design/19) — the old
                path is still in bookmarks and in agents' own links. */}
            <Route path="/conversations" element={<Navigate to="/relay?kind=dm" replace />} />
            <Route path="/tickets" element={<Tickets />} />
            <Route path="/tickets/:key" element={<TicketDetail />} />
            <Route path="/wiki" element={<Wiki />} />
            <Route path="/wiki/:slug" element={<WikiPage />} />
            <Route path="/studio" element={<Studio />} />
            {/* The stage is a URL too: a result can be sent to somebody. */}
            <Route path="/studio/:id" element={<Studio />} />
            <Route path="/artifacts" element={<Artifacts />} />
            {/* The lightbox is a URL (docs/design/23): a picture in a room is
                something you can send somebody. */}
            <Route path="/artifacts/:id" element={<Artifacts />} />
            <Route path="/changes" element={<Changes />} />
            <Route path="/dlq" element={<Dlq />} />
            <Route path="/reporting" element={<Reporting />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/reports/:type" element={<Reports />} />
            <Route path="/reports/:type/:date" element={<Reports />} />
            <Route path="/apps" element={<Apps />} />
            {/* State Apps (docs/design/39). nginx serves /apps/state/ as the
                SPA rather than proxying it as a coded App named "state". */}
            <Route path="/apps/state/:id" element={<StateApp />} />
            <Route path="/apps/state/:id/proposals/:proposalId" element={<ProposalReview />} />
            <Route path="/apps/state/:appId/pages/:page" element={<LiveViewPage />} />
            <Route path="/live-views/:id" element={<LiveViewPage />} />
            <Route path="/live-views/new" element={<LiveViewEditor />} />
            <Route path="/live-views/:id/edit" element={<LiveViewEditor />} />
            <Route path="/help" element={<Help />} />
            <Route path="/help/:slug" element={<Help />} />
            <Route path="/memories" element={<Memories />} />
            <Route path="/skills" element={<Skills />} />
            <Route path="/schedules" element={<Schedules />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/ui-designer" element={<UiDesigner />} />
            <Route path="/ui-designer/:slug/play" element={<UiDesignerPlay />} />
            <Route path="/ui-designer/:slug" element={<UiDesignerDocument />} />
            <Route path="/rapid-chats" element={<RapidChats />} />
            <Route path="/village" element={<VillageScene />} />
            <Route path="/village/details" element={<Village />} />
            <Route path="/village/replay" element={<VillageReplay />} />
            <Route path="/village/replay/:ref" element={<VillageReplay />} />
            <Route path="/village/changes" element={<VillageChanges />} />
            <Route path="/village/settings" element={<VillageSettings />} />
            <Route path="/village/glossary" element={<VillageGlossary />} />
            <Route path="/secrets" element={<Secrets />} />
            <Route path="/settings/local-personas" element={<LocalPersonaSessions />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/settings/users" element={<SettingsUsers />} />
            <Route path="/settings/groups" element={<SettingsGroups />} />
            <Route path="/backups" element={<Backups />} />
            <Route path="/settings/restore" element={<RestoreReport />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
