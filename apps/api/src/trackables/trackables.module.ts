import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { TrackablesController } from "./trackables.controller";
import { TrackablesImportService } from "./trackables-import.service";

@Module({
  imports: [AuthModule],
  controllers: [TrackablesController],
  providers: [TrackablesImportService]
})
export class TrackablesModule {}
